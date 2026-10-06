import { SLOTS, CORE_START, CORE_END, minutesToLabel, isCore, slotEnd, slotRange, slotToMinutes } from "./time.js";
import { setStatus, flash } from "./ui.js";

// 30分枠の列（section）の描画・読み書き・自動保存。予実ページと履歴ページで共通に使う

// data-readonly の列は閲覧専用。入力しないので input ではなく表示要素（p / span）で描く
export const isReadonlySection = (section) => "readonly" in section.dataset;
// 閲覧専用欄は input ではなく表示要素（p / span）なので、値の読み出し口を揃える
export const fieldValue = (el) => el.value ?? el.textContent;

// 枠の行に付ける区切りのクラス。コア時間外は optional（背景を灰色に）、10:00 と 19:00 の行は core-start（上に太線）。
// 履歴ページのカレンダーの行にも同じ区切りを付ける
export const slotDividerClasses = (start) => [
  ...(isCore(start) ? [] : ["optional"]),
  ...(start === minutesToLabel(CORE_START) || start === minutesToLabel(CORE_END) ? ["core-start"] : []),
];

// 枠の末尾に並べる小さなボタン
export function createSlotButton(label, title) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "slot-btn";
  button.textContent = label;
  button.title = title;
  button.tabIndex = -1; // Tab は入力欄だけを巡回させ、枠内ボタンには止めない
  return button;
}

// section の .slots に30分枠の行を並べる。入力されたら onInput を呼ぶ。
// 各行は data-slot に開始時刻を持つ。ボタンは各ページが行の末尾に足す。
export function renderSlots(section, onInput) {
  const container = section.querySelector(".slots");
  const isReadonly = isReadonlySection(section);
  for (const start of SLOTS) {
    const row = document.createElement("div");
    row.classList.add("slot", ...slotDividerClasses(start));
    row.innerHTML = `<span class="time">${slotRange(start)}</span>`;
    row.dataset.slot = start;

    const task = document.createElement(isReadonly ? "p" : "input");
    task.className = "task";
    if (!isReadonly) {
      task.type = "text";
      task.name = `${section.dataset.field}${section.dataset.offset}-${start}`;
      task.addEventListener("input", onInput);
    }
    row.appendChild(task);

    const progress = document.createElement(isReadonly ? "span" : "input");
    progress.className = "progress";
    if (!isReadonly) {
      progress.type = "number";
      progress.name = `${section.dataset.field}${section.dataset.offset}-${start}-progress`;
      progress.min = "0";
      progress.max = "100";
      progress.step = "5";
      progress.tabIndex = -1; // Tab はタスク欄だけを巡回させる。進捗はクリックで選ぶ
      progress.addEventListener("input", onInput);
      progress.addEventListener("change", () => {
        // 手入力の範囲外値を確定時に丸める
        if (progress.value !== "") {
          progress.value = Math.min(100, Math.max(0, Number(progress.value)));
          onInput();
        }
      });
    }
    row.appendChild(progress);

    const percent = document.createElement("span");
    percent.className = "percent";
    percent.textContent = "%";
    // 閲覧専用欄では進捗の記載がある枠だけ fill() で表示する
    if (isReadonly) percent.hidden = true;
    row.appendChild(percent);

    container.appendChild(row);
  }
}

// ひとつ上の枠の内容をコピーするボタン（同上）を、列の各行に足す
export function addCopyUpButtons(section, onInput) {
  for (const row of section.querySelectorAll(".slot")) {
    const copyUp = createSlotButton("〃", "上をコピー");
    // 先頭の枠には「上」がない。列内の入力欄の幅を揃えるため、ボタンは消さず場所だけ残す
    if (row.dataset.slot === SLOTS[0]) copyUp.style.visibility = "hidden";
    copyUp.addEventListener("click", () => {
      row.querySelector(".task").value = row.previousElementSibling.querySelector(".task").value;
      onInput();
      flash(copyUp, "✓");
    });
    row.appendChild(copyUp);
  }
}

// 保存形式は { text, progress? }。progress なしならキー自体を省く。
// 旧形式（文字列のみ）のデータも読めるようにしておく。
const normalizeEntry = (entry) =>
  typeof entry === "string" ? { text: entry } : (entry ?? { text: "" });

// 枠の内容を、同じ内容が続く枠ごとにまとめる。カレンダーに予定として出すため。
// 返り値は { start: "HH:MM", end: "HH:MM", label }[]
export function slotBlocks(entries) {
  const blocks = [];
  for (const start of SLOTS) {
    const { text = "" } = normalizeEntry(entries[start]);
    if (!text) continue;
    const last = blocks.at(-1);
    if (last?.label === text && last.end === start) last.end = slotEnd(start);
    else blocks.push({ start, end: slotEnd(start), label: text });
  }
  return blocks;
}

// 枠ごとに、その枠と重なる予定の名前（候補）を集める。
// items は { label, start, end }（start / end はその日の経過分）。候補は items の順に並べる（同じ名前は1回だけ）。
// 重なりが minOverlap 分に満たない予定は候補にしない。
// includeFilled が false なら、既に入力のある枠は対象にしない。true でも、候補を全部入れて今の内容と同じになる枠は除く。
// 返り値は { row, labels, current }[]（current は今の内容）。Google カレンダーの予定取得と、Claude 履歴の要約の反映で使う
export function slotSuggestions(section, items, { minOverlap = 0, includeFilled = false } = {}) {
  const suggestions = [];
  for (const row of section.querySelectorAll(".slot")) {
    const current = row.querySelector(".task").value.trim();
    if (current && !includeFilled) continue;
    const slotStart = slotToMinutes(row.dataset.slot);
    const slotFinish = slotStart + 30;
    const labels = items
      .filter((item) => {
        const overlap = Math.min(item.end, slotFinish) - Math.max(item.start, slotStart);
        return overlap > 0 && overlap >= minOverlap;
      })
      .map((item) => item.label);
    const unique = [...new Set(labels)];
    if (unique.length > 0 && unique.join(", ") !== current) suggestions.push({ row, labels: unique, current });
  }
  return suggestions;
}

// 空いている枠に、slotSuggestions の候補を全部カンマ区切りで入れる（既に入力のある枠は上書きしない）。埋めた枠の数を返す
export function fillEmptySlots(section, items) {
  const suggestions = slotSuggestions(section, items);
  for (const { row, labels } of suggestions) row.querySelector(".task").value = labels.join(", ");
  return suggestions.length;
}

export function collect(section) {
  const entries = {};
  for (const row of section.querySelectorAll(".slot")) {
    const text = fieldValue(row.querySelector(".task")).trim();
    const progressValue = fieldValue(row.querySelector(".progress"));
    if (!text && progressValue === "") continue;
    const entry = { text };
    if (progressValue !== "") {
      entry.progress = Math.min(100, Math.max(0, Number(progressValue)));
    }
    entries[row.dataset.slot] = entry;
  }
  return entries;
}

export function fill(section, entries) {
  const isReadonly = isReadonlySection(section);
  for (const row of section.querySelectorAll(".slot")) {
    const { text = "", progress } = normalizeEntry(entries[row.dataset.slot]);
    const task = row.querySelector(".task");
    const progressEl = row.querySelector(".progress");
    if (isReadonly) {
      task.textContent = text;
      task.title = text; // … で切れた分もホバーで読めるようにする
      progressEl.textContent = progress ?? "";
      // 進捗の記載がない枠は進捗欄ごと隠す
      progressEl.hidden = progress == null;
      row.querySelector(".percent").hidden = progress == null;
    } else {
      task.value = text;
      progressEl.value = progress ?? "";
    }
  }
}

function buildText(section) {
  const entries = collect(section);
  const lines = [];
  for (const start of SLOTS) {
    const entry = entries[start];
    const text = entry?.text ?? "";
    if (isCore(start) || text) {
      const time = slotRange(start);
      let line = text ? `${time} | ${text}` : time;
      if (entry?.progress != null) line += ` (${entry.progress}%)`;
      lines.push(line);
    }
  }
  return lines.join("\n");
}

// 列見出しの「コピー」ボタンで、日報用テキストをクリップボードへコピーする
export function bindCopyButton(section) {
  const button = section.querySelector(".copy");
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(buildText(section));
    flash(button, "コピーしました", 1500);
  });
}

// 入力が止まってから 500ms 後に save を呼ぶ。save は fetch の Response の配列を返す。
// flush は保留中の保存をすぐに確定させる（日付を切り替える前に、旧日付へ保存するため）。
export function createAutoSave(save) {
  let timer = null;
  async function run() {
    timer = null;
    try {
      const results = await save();
      const ok = results.every((r) => r.ok);
      setStatus(ok ? "保存済み" : "保存に失敗しました", !ok);
    } catch {
      // サーバー停止などで fetch 自体が失敗した場合
      setStatus("保存に失敗しました", true);
    }
  }
  return {
    schedule() {
      setStatus("編集中…");
      clearTimeout(timer);
      timer = setTimeout(run, 500);
    },
    async flush() {
      if (!timer) return;
      clearTimeout(timer);
      await run();
    },
  };
}
