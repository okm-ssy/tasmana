import { readFile } from "node:fs/promises";
import { join, extname, sep } from "node:path";

export function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

export function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// date クエリパラメータを検証して返す。不正なら 400 を送って null を返す。
export function getDateParam(url, res) {
  const date = url.searchParams.get("date");
  if (!date || !DATE_PATTERN.test(date)) {
    sendJson(res, 400, { error: "date は YYYY-MM-DD 形式で指定してください" });
    return null;
  }
  return date;
}

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

// publicDir 配下のファイルを配信する。配信したら true、対象外なら false を返す。
export async function serveStatic(res, publicDir, pathname) {
  if (pathname === "/") pathname = "/week.html"; // 普段の画面は週の Claude 履歴
  const file = join(publicDir, pathname);
  // join が ".." を正規化するため、publicDir の外に出るパスはここで弾ける
  if (!file.startsWith(publicDir + sep)) return false;
  const type = CONTENT_TYPES[extname(file)];
  if (!type) return false;
  let content;
  try {
    content = await readFile(file);
  } catch (err) {
    if (err.code === "ENOENT") return false;
    throw err;
  }
  res.writeHead(200, { "Content-Type": type });
  res.end(content);
  return true;
}
