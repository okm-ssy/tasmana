import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { basename, join } from "node:path";

// Claude Code の会話履歴（~/.claude/projects/<プロジェクト>/<セッション>.jsonl）から、
// 指定日にユーザーが送った発言を集めて、予定（events）にまとめる。
// サブエージェントの履歴（<セッション>/subagents/）は読まない。

const PROJECTS_DIR = join(homedir(), ".claude", "projects");

// 記録がこれより長く途切れたら、作業が途切れたとみなす。
// 発言の続きの作業をどこまで伸ばすかと、同じラベルの発言をまとめるかの両方に使う
const IDLE_GAP_MS = 30 * 60 * 1000;

// Claude Code の仕様変更に気づけるよう、これまでに見たことのある形式を持っておく。
// ここにない値が来たら warning を出す。要約に影響しないと確認できたら、ここに足す。
const KNOWN_TYPES = new Set([
  "user", "assistant", "system", "attachment", "progress",
  "file-history-snapshot", "file-history-delta", "last-prompt", "ai-title", "custom-title",
  "mode", "permission-mode", "atis-latch", "queue-operation", "bridge-session",
  "worktree-state", "cost-state", "relocated", "agent-name", "pr-link",
  "api-request", "api-request-shape", "api-request-blob",
]);
// 要約に使う行の種類。その日に記録があるのに1行もなければ、形式が変わって消えたとみなして error にする。
// 止めないと、発言のない日として空の要約で上書きしてしまう
const REQUIRED_TYPES = ["user", "assistant"];
const KNOWN_USER_PARTS = new Set(["text", "tool_result"]);

// user 行のうち、ユーザーが打ったのではないもの。スラッシュコマンドや ! コマンドの記録（<command-name> など）、
// 中断の記録、ほかのセッションからの通知がこの形で残る
const NOT_TYPED = /^(<|\[Request interrupted|Another Claude session sent a message)/;

// 形式の変化の記録。同じ内容は件数だけ数える。
// 要約できないものは error、要約に影響しないものは warning に分ける。
class FormatIssues {
  errors = new Map();
  warnings = new Map();
  seenTypes = new Set(); // 指定日の記録にあった行の種類。減った種類に気づくのに使う
  error(message) {
    this.errors.set(message, (this.errors.get(message) ?? 0) + 1);
  }
  warn(message) {
    this.warnings.set(message, (this.warnings.get(message) ?? 0) + 1);
  }
  static list(map) {
    return [...map].map(([message, count]) => `${message}（${count}件）`);
  }
}

// user 行の本文を文字列で返す。読めない形なら error を記録して null を返す
function userText(entry, issues) {
  const content = entry.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) {
    issues.error("user 行の message.content が文字列でも配列でもない");
    return null;
  }
  for (const part of content) {
    if (!KNOWN_USER_PARTS.has(part.type)) issues.warn(`user 行の本文に未知の部品がある: ${part.type}`);
  }
  return content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
}

// 1セッション分の発言を集める。
// 各発言の終了時刻は、次の発言までに記録が続いた最後の時刻にする。
// Claude の返答・ツールの結果・ほかのセッションからの通知は、直前の発言の続きの作業とみなす
// （サブエージェントに任せた作業も、通知が届く間は続いて見える）。
async function readSession(file, dayStart, dayEnd, issues) {
  const prompts = [];
  let current = null; // いま続いている作業のきっかけになった発言
  // 途中で Claude が cd すると cwd が変わるので、リポジトリ名はセッションの最初の cwd から取る
  let project = null;
  const input = createReadStream(file);
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      // 書き込み途中の最終行などで起こる。その1行を飛ばせば要約はできる
      issues.warn("JSON として読めない行がある");
      continue;
    }
    if (!KNOWN_TYPES.has(entry.type)) issues.warn(`未知の行の種類: ${entry.type}`);
    // timestamp を持たない種類もある。読めない日時は比べると false になるので数えない
    const time = new Date(entry.timestamp);
    if (time >= dayStart && time < dayEnd) issues.seenTypes.add(entry.type);
    if (entry.type !== "user" && entry.type !== "assistant") continue;
    project ??= entry.cwd && basename(entry.cwd);

    if (Number.isNaN(time.getTime())) {
      issues.error(`${entry.type} 行の timestamp が読めない`);
      continue;
    }
    // 追記順に並んでいるので、指定日より後に入ったら読み終えてよい
    if (time >= dayEnd) break;

    const text = entry.type === "user" && entry.toolUseResult === undefined ? userText(entry, issues)?.trim() : "";
    const typed = text && !(entry.isMeta || entry.isSidechain || entry.isCompactSummary || NOT_TYPED.test(text));
    if (!typed) {
      // 記録が途切れずに続いていれば作業を伸ばす。途切れたら、あとから記録が来ても伸ばさない
      if (current && time - current.end <= IDLE_GAP_MS) current.end = time;
      else current = null;
      continue;
    }
    if (time < dayStart) {
      current = null;
      continue;
    }

    if (!entry.sessionId) issues.error("user 行に sessionId がない");
    if (entry.cwd === undefined) issues.warn("user 行に cwd がない");
    if (entry.gitBranch === undefined) issues.warn("user 行に gitBranch がない");
    current = {
      start: time,
      end: time,
      text,
      project: project ?? "",
      branch: entry.gitBranch ?? "",
      sessionId: entry.sessionId,
    };
    prompts.push(current);
  }
  input.destroy();
  return prompts;
}

// date（"YYYY-MM-DD"、サーバーのローカル時刻）にユーザーが送った発言を、時刻順に返す。
// 要約できない形式の変化があれば例外を投げる。warning は返り値で返す。
export async function collectPrompts(date) {
  const dayStart = new Date(`${date}T00:00:00`);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const issues = new FormatIssues();
  const prompts = [];
  for (const dir of await readdir(PROJECTS_DIR, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const file of await readdir(join(PROJECTS_DIR, dir.name), { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith(".jsonl")) continue;
      const path = join(PROJECTS_DIR, dir.name, file.name);
      // 指定日より前に書き終わったファイルには、その日の発言はない
      if ((await stat(path)).mtime < dayStart) continue;
      // 一度に開くファイルが増えすぎないよう、1つずつ読む
      prompts.push(...(await readSession(path, dayStart, dayEnd, issues)));
    }
  }

  // 増えた種類は KNOWN_TYPES で、減った種類はここで気づく
  if (issues.seenTypes.size > 0) {
    for (const type of REQUIRED_TYPES) {
      if (!issues.seenTypes.has(type)) issues.error(`その日の記録に ${type} 行が1行もない`);
    }
  }
  if (issues.errors.size > 0) {
    throw new Error(`Claude Code の履歴の形式が変わったため、要約できません: ${FormatIssues.list(issues.errors).join(" / ")}`);
  }
  prompts.sort((a, b) => a.start - b.start);
  return { prompts, warnings: FormatIssues.list(issues.warnings) };
}

// 発言とラベル（labels[i] が prompts[i] のラベル）から予定を作る。
// 同じセッションで同じラベルが続く発言は1つにまとめる。時刻は date の 0:00 からの "HH:MM"。
export function toEvents(date, prompts, labels) {
  const dayStart = new Date(`${date}T00:00:00`);
  const toLabel = (time) => {
    const minutes = Math.min(Math.floor((time - dayStart) / 60000), 24 * 60);
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  };

  const events = [];
  const lastBySession = new Map(); // セッションごとに、最後に作った予定
  prompts.forEach((prompt, i) => {
    const label = labels[i];
    const last = lastBySession.get(prompt.sessionId);
    if (last && last.label === label && prompt.start - last.end <= IDLE_GAP_MS) {
      last.end = prompt.end;
      return;
    }
    const event = { ...prompt, label };
    events.push(event);
    lastBySession.set(prompt.sessionId, event);
  });
  return events.map(({ start, end, label, project, branch, sessionId }) => ({
    start: toLabel(start),
    end: toLabel(end),
    label,
    project,
    branch,
    sessionId,
  }));
}
