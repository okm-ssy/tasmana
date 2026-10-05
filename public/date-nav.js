import { today } from "./time.js";
import { nextWorkday } from "./day-api.js";

// ヘッダーの日付ナビ（◀ ▶ / 今日 / カレンダー）。日付が変わったら load を呼ぶ。
// ◀ ▶ は営業日単位で移動する（土日・祝日はカレンダー選択でのみ開ける）。
// 返り値は、日付を指定して表示を切り替える関数。
export function bindDateNav(load) {
  const dateInput = document.getElementById("date");
  const setDate = (dateStr) => {
    dateInput.value = dateStr;
    return load();
  };
  document.getElementById("prev").addEventListener("click", async () => setDate((await nextWorkday(dateInput.value, -1)).date));
  document.getElementById("next").addEventListener("click", async () => setDate((await nextWorkday(dateInput.value, 1)).date));
  document.getElementById("today").addEventListener("click", () => setDate(today()));
  dateInput.addEventListener("change", load);
  return setDate;
}
