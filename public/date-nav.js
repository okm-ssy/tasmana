import { today } from "./time.js";
import { nextWorkday } from "./day-api.js";

// ◀ ▶ の既定の動き。営業日単位で移動する（土日・祝日はカレンダー選択でのみ開ける）
const moveWorkday = async (dateStr, step) => (await nextWorkday(dateStr, step)).date;

// ヘッダーの日付ナビ（◀ ▶ / 今日 / カレンダー）。日付が変わったら load を呼ぶ。
// move(日付, +1 か -1) は ◀ ▶ で移る先の日付を返す。
// 返り値は、日付を指定して表示を切り替える関数。
export function bindDateNav(load, move = moveWorkday) {
  const dateInput = document.getElementById("date");
  const setDate = (dateStr) => {
    dateInput.value = dateStr;
    return load();
  };
  document.getElementById("prev").addEventListener("click", async () => setDate(await move(dateInput.value, -1)));
  document.getElementById("next").addEventListener("click", async () => setDate(await move(dateInput.value, 1)));
  document.getElementById("today").addEventListener("click", () => setDate(today()));
  dateInput.addEventListener("change", load);
  return setDate;
}
