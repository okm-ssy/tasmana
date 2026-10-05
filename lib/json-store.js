import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";

// JSON ファイルの読み書き共通基盤。すべての保存データはこのモジュールを通す。

// ファイルが肥大化しないよう、日付を月単位（data/<prefix>YYYYMM.json）に分けて保存する。
// date は検証済みの "YYYY-MM-DD" 前提。
export const monthFile = (dataDir, prefix, date) =>
  join(dataDir, `${prefix}${date.slice(0, 4)}${date.slice(5, 7)}.json`);

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return fallback;
    throw err;
  }
}

// 書き込み途中のクラッシュでファイルが壊れないよう一時ファイル経由で置き換える。
// rename を原子的にするため tmp は同じディレクトリに置き、名前にプロセス ID を含めて競合を避ける。
async function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await rename(tmp, file);
}

// ファイル単位で更新を直列化する。
// 同じファイルに複数の PUT が同時に来ると、一時ファイルの競合や lost update が起こるため。
const queues = new Map();
export function updateJson(file, fallback, mutate) {
  const queue = queues.get(file) ?? Promise.resolve();
  const result = queue.then(async () => {
    const data = await readJson(file, fallback);
    await mutate(data);
    await writeJson(file, data);
  });
  queues.set(file, result.catch(() => {}));
  return result;
}
