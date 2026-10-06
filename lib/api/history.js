import { sendJson, getDateParam } from "../http.js";
import { readJson, updateJson, monthFile } from "../json-store.js";
import { collectPrompts, toEvents } from "../claude-history.js";
import { labelPrompts } from "../summarize.js";

// いま要約している日付。claude -p は同時に1つだけ走らせる（利用枠を重ねて使わないため）。
// ブラウザのリロードや別のタブからの要約も防げるよう、サーバーで持つ
let summarizingDate = null;

// Claude Code の会話履歴の要約（data/historyYYYYMM.json）
export async function handleHistory(req, res, url, dataDir) {
  const date = getDateParam(url, res);
  if (!date) return;
  const file = monthFile(dataDir, "history", date);

  if (req.method === "GET") {
    const data = await readJson(file, {});
    sendJson(res, 200, data[date] ?? { events: [] });
    return;
  }

  // 指定日の要約を作り直して保存する。warning は保存せず、結果と一緒に返すだけ
  if (req.method === "POST") {
    if (summarizingDate) {
      sendJson(res, 409, { error: `${summarizingDate} の要約が終わるまで待ってください` });
      return;
    }
    summarizingDate = date;
    try {
      const { prompts, warnings } = await collectPrompts(date);
      // 発言がない日は claude を呼ばずに、空の要約で上書きする
      const labeled = prompts.length > 0
        ? await labelPrompts(date, prompts, await recentActualTexts(dataDir, date))
        : { labels: [], warnings: [] };
      const summary = { generatedAt: new Date().toISOString(), events: toEvents(date, prompts, labeled.labels) };
      await updateJson(file, {}, (data) => {
        data[date] = summary;
      });
      const allWarnings = [...warnings, ...labeled.warnings];
      if (allWarnings.length > 0) console.warn(`history ${date}:`, allWarnings);
      sendJson(res, 200, { ...summary, warnings: allWarnings });
    } catch (err) {
      console.error(err);
      sendJson(res, 502, { error: err.message });
    } finally {
      summarizingDate = null;
    }
    return;
  }

  sendJson(res, 404, { error: "not found" });
}

// ラベルの書き方の参考に、date より前の直近5日分の実績の作業名を集める。月初でも拾えるよう前月の分も見る
async function recentActualTexts(dataDir, date) {
  const [year, month] = date.split("-").map(Number);
  const prevMonth = new Date(year, month - 2, 1).toLocaleDateString("sv-SE");
  const days = {
    ...(await readJson(monthFile(dataDir, "todo", prevMonth), {})),
    ...(await readJson(monthFile(dataDir, "todo", date), {})),
  };
  const texts = Object.keys(days)
    .filter((day) => day < date)
    .sort()
    .slice(-5)
    .flatMap((day) => Object.values(days[day].actual ?? {}))
    .map((entry) => (typeof entry === "string" ? entry : entry.text)); // 旧形式（文字列のみ）も読む
  return [...new Set(texts)].filter(Boolean);
}
