import { sendJson, getDateParam } from "../http.js";
import { fetchCalendarEvents } from "../google-calendar.js";

export async function handleCalendar(req, res, url) {
  if (req.method !== "GET") {
    sendJson(res, 404, { error: "not found" });
    return;
  }
  const date = getDateParam(url, res);
  if (!date) return;

  if (!process.env.GOOGLE_REFRESH_TOKEN) {
    sendJson(res, 503, { error: ".env に Google 認証情報が設定されていません" });
    return;
  }
  try {
    const events = await fetchCalendarEvents(date);
    sendJson(res, 200, { events });
  } catch (err) {
    console.error(err);
    sendJson(res, 502, { error: "カレンダーの取得に失敗しました" });
  }
}
