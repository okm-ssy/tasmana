import { addDays, isWeekend } from "./time.js";

// 1日分の予定・実績（/api/todo）の読み書き

export const fetchDay = async (date) => (await fetch(`/api/todo?date=${date}`)).json();
export const putDay = (date, body) =>
  fetch(`/api/todo?date=${date}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// step 方向（+1/-1）に進んで最初の営業日（土日でも祝日でもない日）とそのデータを返す
export async function nextWorkday(dateStr, step = 1) {
  let date = addDays(dateStr, step);
  for (; ;) {
    if (!isWeekend(date)) {
      const day = await fetchDay(date);
      if (!day.holiday) return { date, day };
    }
    date = addDays(date, step);
  }
}
