import { readFileSync } from "node:fs";

// .env を読み込む（依存パッケージを増やさないための最小パーサ）。
// 既に環境変数が指定されていればそちらを優先する。
export function loadEnv(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  for (const line of text.split("\n")) {
    if (/^\s*(#|$)/.test(line)) continue;
    const m = line.match(/^\s*([\w.]+)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    const value = m[2].trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = value;
  }
}
