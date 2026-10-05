import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { loadEnv } from "./lib/env.js";
import { sendJson, serveStatic } from "./lib/http.js";
import { handleTodo } from "./lib/api/todo.js";
import { handleCalendar } from "./lib/api/calendar.js";
import { handleChecklist } from "./lib/api/checklist.js";
import { handleHistory } from "./lib/api/history.js";

const ROOT = dirname(fileURLToPath(import.meta.url));
loadEnv(join(ROOT, ".env"));

const DATA_DIR = process.env.DATA_DIR || join(ROOT, "data");
const PUBLIC_DIR = join(ROOT, "public");
const PORT = process.env.PORT || 8020;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (url.pathname === "/api/todo") {
      await handleTodo(req, res, url, DATA_DIR);
      return;
    }
    if (url.pathname === "/api/calendar") {
      await handleCalendar(req, res, url);
      return;
    }
    if (url.pathname === "/api/history") {
      await handleHistory(req, res, url, DATA_DIR);
      return;
    }
    if (url.pathname === "/api/checklist") {
      await handleChecklist(req, res, url, DATA_DIR);
      return;
    }
    if (req.method === "GET" && (await serveStatic(res, PUBLIC_DIR, url.pathname))) {
      return;
    }
    sendJson(res, 404, { error: "not found" });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: "internal error" });
  }
});

// 保存先ディレクトリを起動時に一度だけ用意する（初回起動時のみ実際に作成される）。
await mkdir(DATA_DIR, { recursive: true });

server.listen(PORT, "127.0.0.1", () => {
  console.log(`tasmana: http://localhost:${PORT}`);
});
