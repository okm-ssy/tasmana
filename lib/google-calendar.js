// Google カレンダー連携。トークンはサーバー側だけで扱い、ブラウザには渡さない。
// 依存パッケージは増やさず REST API を直接呼ぶ。

// リフレッシュトークンからアクセストークンを発行する。
// アクセストークンは約1時間で失効するため、失効まではメモリにキャッシュして使い回す。
let cachedToken = null; // { value, expiresAt }
async function getAccessToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    throw new Error(`token refresh failed (${res.status}): ${await res.text()}`);
  }
  const json = await res.json();
  cachedToken = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return cachedToken.value;
}

// 指定日（ローカル時刻の0:00〜翌0:00）の予定一覧を取得する。
export async function fetchCalendarEvents(date) {
  const token = await getAccessToken();
  const dayStart = new Date(`${date}T00:00:00`);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const calendarId = process.env.GOOGLE_CALENDAR_ID || "primary";
  const api = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
  );
  api.searchParams.set("timeMin", dayStart.toISOString());
  api.searchParams.set("timeMax", dayEnd.toISOString());
  api.searchParams.set("singleEvents", "true"); // 繰り返し予定を実体に展開する
  api.searchParams.set("orderBy", "startTime");

  const res = await fetch(api, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    throw new Error(`calendar fetch failed (${res.status}): ${await res.text()}`);
  }
  const json = await res.json();
  return (json.items ?? []).map((e) => ({
    summary: e.summary || "(無題)",
    start: e.start.dateTime ?? e.start.date,
    end: e.end.dateTime ?? e.end.date,
    allDay: !e.start.dateTime, // 終日予定は date のみで dateTime を持たない
  }));
}
