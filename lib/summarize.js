import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";

// claude -p（Claude Code のヘッドレス実行）で、発言ごとに話題のラベルを付ける。
// 時刻は履歴の事実を使うので、LLM にはラベルだけを決めさせる。

const execFileAsync = promisify(execFile);

const MODEL = "sonnet";
const TIMEOUT_MS = 3 * 60 * 1000;
const TEXT_LIMIT = 200; // 1発言あたり、LLM に渡す文字数

const SCHEMA = {
  type: "object",
  properties: {
    labels: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, label: { type: "string" } },
        required: ["id", "label"],
      },
    },
  },
  required: ["labels"],
};

const hhmm = (time) => time.toTimeString().slice(0, 5);

function buildPrompt(date, prompts, examples) {
  const lines = prompts.map((p, id) =>
    [id, hhmm(p.start), `${p.project} ${p.branch}`, p.sessionId.slice(0, 8), p.text.replace(/\s+/g, " ").slice(0, TEXT_LIMIT)].join(" | "),
  );
  return [
    `${date} に、ある開発者が Claude Code に送った発言の一覧です。`,
    "各発言に、その発言の「話題の中心」を表すラベルを付けてください。ラベルは、1日の作業をカレンダーに並べて見返すときの見出しになります。",
    "",
    "ルール:",
    "- ラベルは日本語で 20 文字以内にする",
    "- イシュー番号（#1234 など）がわかるときは、ラベルの先頭に付ける",
    "- 同じ話題には、セッションやリポジトリが違っても、まったく同じ文字列のラベルを付ける",
    "- 「ok」「コミットして」のような短い返事や指示は、同じセッションの前後の発言と同じラベルにする",
    "- ラベルの種類を増やしすぎない。1日で 3〜10 種類くらいを目安にする",
    "- すべての id にラベルを付ける",
    ...(examples.length > 0
      ? ["", "この開発者が日報に書いている作業名の例です。書き方の参考にしてください:", examples.join(" / ")]
      : []),
    "",
    "発言の一覧（id | 時刻 | リポジトリ ブランチ | セッション | 発言）:",
    ...lines,
  ].join("\n");
}

// prompts と同じ順のラベルの配列と、warning を返す。要約できないときは例外を投げる。
// examples は書き方の参考にする、日報の作業名の例。
export async function labelPrompts(date, prompts, examples) {
  const args = [
    "-p",
    "--model", MODEL,
    "--output-format", "json",
    "--json-schema", JSON.stringify(SCHEMA),
    "--tools", "", // ラベルを付けるだけなので、道具は使わせない
    // 要約のための会話を履歴に残さない。残すと、次の要約でこの会話自体を作業として拾ってしまう
    "--no-session-persistence",
  ];
  let stdout;
  try {
    // プロジェクトの CLAUDE.md を読ませないよう、作業ディレクトリは一時ディレクトリにする
    const run = execFileAsync("claude", args, { cwd: tmpdir(), timeout: TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 });
    // 発言が多い日はコマンド引数の長さ制限を超えうるので、プロンプトは標準入力で渡す
    run.child.stdin.end(buildPrompt(date, prompts, examples));
    ({ stdout } = await run);
  } catch (err) {
    if (err.code === "ENOENT") throw new Error("claude コマンドが見つかりません");
    if (err.killed) throw new Error("要約が時間内に終わりませんでした");
    throw new Error(`claude -p が失敗しました: ${(err.stderr || err.stdout || err.message).slice(0, 300)}`);
  }

  // ここから下は claude -p の出力形式に頼っている。想定と違えば要約できないので error にする
  let result;
  try {
    result = JSON.parse(stdout);
  } catch {
    throw new Error("claude -p の出力が JSON ではないため、要約できません");
  }
  if (result.is_error) throw new Error(`claude -p がエラーを返しました: ${String(result.result).slice(0, 300)}`);
  const labels = result.structured_output?.labels;
  if (!Array.isArray(labels)) {
    throw new Error("claude -p の出力形式が変わったため、要約できません: structured_output.labels がない");
  }

  const byId = new Map(labels.map(({ id, label }) => [id, label]));
  const missing = prompts.filter((_, id) => !byId.get(id)).length;
  return {
    labels: prompts.map((_, id) => byId.get(id) || "未分類"),
    warnings: missing > 0 ? [`ラベルが付かなかった発言がある（${missing}件）`] : [],
  };
}
