import { shortDate } from "./time.js";
import { createDayPanel } from "./day-panel.js";

// 1日分の入力ダイアログ。中身は週の画面の上段と同じ入力パネル（day-panel.js）で、任意の日を開ける

const dialog = document.getElementById("editor");
const panel = createDayPanel(dialog.querySelector(".editor-body"));
let resolveClose = null;

dialog.querySelector(".close").addEventListener("click", () => dialog.close());
// ダイアログの外（背景）を押したら閉じる。背景を押すと対象は dialog 自体になる。
// 入力欄で文字を選んだまま外で離したときに閉じないよう、押し始めも外のときだけにする
let pressedOutside = false;
dialog.addEventListener("mousedown", (event) => {
  pressedOutside = event.target === dialog;
});
dialog.addEventListener("click", (event) => {
  if (pressedOutside && event.target === dialog) dialog.close();
});
// Esc で閉じたときも含め、閉じるときに編集中の保存を確定させてから知らせる
dialog.addEventListener("close", async () => {
  await panel.flush();
  resolveClose?.();
});

// dateStr の入力ダイアログを開く。閉じたら解決する Promise を返す
export async function openDayEditor(dateStr) {
  await panel.open(dateStr);
  dialog.querySelector(".editor-title").textContent = `${shortDate(dateStr)} の入力`;
  dialog.showModal();
  return new Promise((resolve) => {
    resolveClose = resolve;
  });
}
