// 30分枠と日付の計算。予実ページと履歴ページで共通に使う

export const DAY_START = 8 * 60;   // 8:00
export const DAY_END = 22 * 60;    // 22:00
export const CORE_START = 10 * 60; // 10:00 〜 これより前は入力時のみ出力
export const CORE_END = 19 * 60;   // 19:00 〜 これ以降は入力時のみ出力

export const minutesToLabel = (m) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export const SLOTS = [];
for (let m = DAY_START; m < DAY_END; m += 30) SLOTS.push(minutesToLabel(m));

// "HH:MM" をその日の経過分に変換する
export const slotToMinutes = (slot) => {
  const [h, mi] = slot.split(":").map(Number);
  return h * 60 + mi;
};

export const isCore = (start) => {
  const m = slotToMinutes(start);
  return m >= CORE_START && m < CORE_END;
};
export const slotEnd = (start) => minutesToLabel(slotToMinutes(start) + 30);
// 日報のコピーに出す枠の時刻。"13:30~14:00"。画面には枠の始まりの時刻だけを出す
export const slotRange = (start) => `${start}~${slotEnd(start)}`;

export const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD（ローカル時刻基準）

export const addDays = (dateStr, days) => {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("sv-SE");
};
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
export const weekday = (dateStr) => WEEKDAYS[new Date(dateStr + "T00:00:00").getDay()];
export const monthDay = (dateStr) => {
  const [, m, d] = dateStr.split("-").map(Number);
  return `${m}/${d}`;
};
export const shortDate = (dateStr) => `${monthDay(dateStr)} (${weekday(dateStr)})`;
export const isWeekend = (dateStr) => {
  const day = new Date(dateStr + "T00:00:00").getDay();
  return day === 0 || day === 6;
};
