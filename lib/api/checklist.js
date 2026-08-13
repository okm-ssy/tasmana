import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readBody, sendJson } from "../http.js";
import { readJson, updateJson } from "../json-store.js";

// 観点チェックリスト。予実と違い月次で増えないため、単一ファイルに保存する。
const checklistFile = (dataDir) => join(dataDir, "checklist.json");

// ラベル3軸。選択肢マスタは環境ごとに違うので git 管理外の data/ に置く
const LABEL_AXES = ["phases", "products", "aspects"];
const optionsFile = (dataDir) => join(dataDir, "checklist-options.json");

// id / createdAt はサーバー採番のため、クライアントからは書き換え不可
const STRING_FIELDS = ["text", "note"];

// 精査済みの観点（items）と、観点に落とし込む前の生の事象（incidents）を
// 同じファイルの別配列で持つ。kind クエリで操作対象を切り替える（省略時は観点）。
// 事象はラベルを持たない（ラベルが決まるのは観点化するとき）。
const COLLECTIONS = {
  item: { key: "items", arrayFields: LABEL_AXES },
  incident: { key: "incidents", arrayFields: [] },
};

// サーバーは選択肢の妥当性を検証せず、文字列配列としてそのまま保存する
const toStringArray = (value) =>
  Array.isArray(value)
    ? [...new Set(value.map((v) => String(v).trim()).filter(Boolean))]
    : [];

export async function handleChecklist(req, res, url, dataDir) {
  const file = checklistFile(dataDir);

  if (req.method === "GET") {
    // incidents 追加前に保存されたファイルにはキーがないため、ここで欠損を補って返す
    const data = await readJson(file, {});
    // 設定ファイルが無い・壊れていても UI は開けるようにする（選択肢が空になるだけ）
    const options = await readJson(optionsFile(dataDir), {}).catch(() => ({}));
    sendJson(res, 200, {
      items: data.items ?? [],
      incidents: data.incidents ?? [],
      options: Object.fromEntries(LABEL_AXES.map((axis) => [axis, toStringArray(options[axis])])),
    });
    return;
  }

  const collection = COLLECTIONS[url.searchParams.get("kind") ?? "item"];
  if (!collection) {
    sendJson(res, 400, { error: "kind が不正です" });
    return;
  }

  if (req.method === "POST") {
    const body = JSON.parse(await readBody(req));
    const text = String(body.text ?? "").trim();
    if (!text) {
      sendJson(res, 400, { error: "text は必須です" });
      return;
    }
    const item = {
      id: randomUUID(),
      text,
      note: String(body.note ?? "").trim(),
      createdAt: new Date().toLocaleDateString("sv-SE"), // YYYY-MM-DD（ローカル時刻基準）
    };
    for (const field of collection.arrayFields) {
      item[field] = toStringArray(body[field]);
    }
    await updateJson(file, {}, (data) => {
      (data[collection.key] ??= []).push(item);
    });
    sendJson(res, 200, { item });
    return;
  }

  if (req.method === "PUT" || req.method === "DELETE") {
    const id = url.searchParams.get("id");
    if (!id) {
      sendJson(res, 400, { error: "id を指定してください" });
      return;
    }
    const body = req.method === "PUT" ? JSON.parse(await readBody(req)) : null;
    let found = false;
    await updateJson(file, {}, (data) => {
      const list = (data[collection.key] ??= []);
      const index = list.findIndex((item) => item.id === id);
      if (index < 0) return;
      found = true;
      if (req.method === "DELETE") {
        list.splice(index, 1);
        return;
      }
      // 部分更新: body にあるフィールドだけ置き換える（編集中の空文字も受け付ける）
      for (const field of STRING_FIELDS) {
        if (field in body) list[index][field] = String(body[field]).trim();
      }
      for (const field of collection.arrayFields) {
        if (field in body) list[index][field] = toStringArray(body[field]);
      }
    });
    if (!found) {
      sendJson(res, 404, { error: "指定された項目が見つかりません" });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: "not found" });
}
