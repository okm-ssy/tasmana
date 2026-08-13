import { join } from "node:path";
import { readBody, sendJson, getDateParam } from "../http.js";
import { readJson, updateJson } from "../json-store.js";

// ファイルが肥大化しないよう、日付を月単位（data/todoYYYYMM.json）に分けて保存する。
// date は検証済みの "YYYY-MM-DD" 前提。
const monthFile = (dataDir, date) => join(dataDir, `todo${date.slice(0, 4)}${date.slice(5, 7)}.json`);

export async function handleTodo(req, res, url, dataDir) {
  const date = getDateParam(url, res);
  if (!date) return;

  if (req.method === "GET") {
    const data = await readJson(monthFile(dataDir, date), {});
    sendJson(res, 200, data[date] ?? { plan: {}, actual: {} });
    return;
  }

  if (req.method === "PUT") {
    // 部分更新: body にあるフィールドだけ置き換える
    // （翌日の予定だけ保存するとき、その日の実績を消さないため）
    const body = JSON.parse(await readBody(req));
    await updateJson(monthFile(dataDir, date), {}, (data) => {
      const existing = data[date] ?? { plan: {}, actual: {} };
      data[date] = {
        plan: body.plan ?? existing.plan,
        actual: body.actual ?? existing.actual,
      };
      // holiday: false を明示的に送ると解除になる
      if (body.holiday ?? existing.holiday) data[date].holiday = true;
    });
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: "not found" });
}
