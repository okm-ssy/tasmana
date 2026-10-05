// ヘッダーのステータス表示とボタンの一時表示

const statusEl = document.getElementById("status");

export function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
  statusEl.classList.remove("warning");
}

// 処理はできたが、気をつけてほしいことがあるときの表示
export function setWarning(text) {
  setStatus(text);
  statusEl.classList.add("warning");
}

// ボタンのラベルを一時的に差し替えて操作完了を知らせる
export function flash(button, label, ms = 1000) {
  const original = button.textContent;
  button.textContent = label;
  setTimeout(() => (button.textContent = original), ms);
}
