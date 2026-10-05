import { CORE_END, isCore, slotToMinutes, shortDate, today } from "./time.js";
import { fetchDay, putDay, nextWorkday } from "./day-api.js";
import { bindDateNav } from "./date-nav.js";
import { setStatus, flash } from "./ui.js";
import {
  isReadonlySection, fieldValue, createSlotButton, renderSlots, addCopyUpButtons,
  collect, fill, bindCopyButton, createAutoSave,
} from "./slots.js";

const dateInput = document.getElementById("date");
const unmarkHolidayButton = document.getElementById("unmark-holiday");
const sections = [...document.querySelectorAll("section")];
let currentDate = null;  // 表示中データの所属日（保存は必ずこの日付に対して行う）

// 編集可能な各列を、それぞれの対象日付へ保存する。
// 送らないフィールドはサーバー側で保持される（閲覧専用の「昨日たてた予定」は書き込まない）。
const autoSave = createAutoSave(() =>
  Promise.all(
    sections
      .filter((section) => !isReadonlySection(section))
      .map((section) => putDay(section.dataset.date, { [section.dataset.field]: collect(section) })),
  ),
);
const scheduleSave = autoSave.schedule;

// 枠の内容をひとつ右の列へ流し込む「→」ボタンの対応表（コピー元の列 → コピー先の列）
const FORWARD_TARGETS = {
  plan0: { selector: 'section[data-field="actual"][data-offset="0"]', title: "この枠の予定をきょうの実績へコピー" },
  actual0: { selector: 'section[data-field="plan"][data-offset="1"]', title: "この枠の実績をあしたの予定へコピー" },
};

for (const section of sections) {
  renderSlots(section, scheduleSave);
  bindCopyButton(section);

  // きょうの実績・あしたの予定の枠には、ひとつ上の枠の内容をコピーするボタン（同上）を足す
  const hasCopyUp =
    (section.dataset.field === "actual" && section.dataset.offset === "0") ||
    (section.dataset.field === "plan" && section.dataset.offset === "1");
  if (hasCopyUp) addCopyUpButtons(section, scheduleSave);

  const forward = FORWARD_TARGETS[`${section.dataset.field}${section.dataset.offset}`];
  for (const row of section.querySelectorAll(".slot")) {
    const task = row.querySelector(".task");
    const progress = row.querySelector(".progress");

    // 昨日たてた予定（閲覧専用）の枠だけ、クリップボードへのコピーを足す
    if (isReadonlySection(section)) {
      const copyText = createSlotButton("⧉", "タスク文字列をコピー");
      copyText.addEventListener("click", async () => {
        await navigator.clipboard.writeText(fieldValue(task));
        flash(copyText, "✓");
      });
      row.appendChild(copyText);
    }

    // ひとつ右の列（予定→実績 / 実績→あしたの予定）へ流し込むボタン
    if (forward) {
      const toNext = createSlotButton("→", forward.title);
      toNext.addEventListener("click", () => {
        const targetRow = document.querySelector(`${forward.selector} .slot[data-slot="${row.dataset.slot}"]`);
        targetRow.querySelector(".task").value = fieldValue(task);
        targetRow.querySelector(".progress").value = fieldValue(progress);
        scheduleSave();
        flash(toNext, "✓");
      });
      row.appendChild(toNext);
    }
  }
}

const sectionsFor = (offset) =>
  sections.filter((s) => Number(s.dataset.offset) === offset);

async function load() {
  // 日付を切り替える前に、編集中の保存を旧日付で確定させる
  await autoSave.flush();
  currentDate = dateInput.value;
  const todayData = await fetchDay(currentDate);

  // currentDate を起点に、後続の営業日を5日分（あした〜5日後）たどる
  const upcoming = [];
  let cursor = currentDate;
  for (let i = 0; i < 5; i++) {
    const workday = await nextWorkday(cursor);
    upcoming.push(workday);
    cursor = workday.date;
  }

  for (const section of sectionsFor(0)) {
    const day = section.dataset.field === "plan" ? todayData.plan : todayData.actual;
    fill(section, day ?? {});
    section.querySelector(".day-label").textContent = shortDate(currentDate);
    section.dataset.date = currentDate;
  }
  for (let offset = 1; offset <= 5; offset++) {
    const { date, day } = upcoming[offset - 1];
    for (const section of sectionsFor(offset)) {
      fill(section, day.plan ?? {});
      section.dataset.date = date;
      // あした列は固定見出し＋日付ラベル、下段（2日後〜）は日付そのものを見出しにする
      const dayLabel = section.querySelector(".day-label");
      if (dayLabel) dayLabel.textContent = shortDate(date);
      else section.querySelector("h2").textContent = shortDate(date);
    }
  }
  unmarkHolidayButton.hidden = !todayData.holiday;
  setStatus("");
}

// きょうの実績 → あしたの予定 の順で、コア時間の最初の空き枠にフォーカスする
function focusFirstEmpty() {
  const [, actualToday, planNext] = sections;
  for (const section of [actualToday, planNext]) {
    for (const row of section.querySelectorAll(".slot")) {
      const task = row.querySelector(".task");
      if (isCore(row.dataset.slot) && !task.value.trim()) {
        task.focus();
        return;
      }
    }
  }
}

const setDate = bindDateNav(load);

// 「あした」「2日後〜5日後」各列の「祝日にする」。押した列の日付を祝日にして読み直す
for (const button of document.querySelectorAll(".mark-holiday")) {
  button.addEventListener("click", async () => {
    await putDay(button.closest("section").dataset.date, { holiday: true });
    await load();
  });
}
unmarkHolidayButton.addEventListener("click", async () => {
  await putDay(currentDate, { holiday: false });
  await load();
});

// ISO 文字列をその日の経過分（ローカル時刻）に変換する
const isoToMinutes = (iso) => {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
};

// カレンダー上の予定名がこの表に完全一致したら、枠には短い名前のほうを入れる
const EVENT_RENAMES = {
  "5分朝会☀": "朝会",
};

// 取得した予定を指定列の空き枠に流し込む。
// 予定が重なる30分枠すべてを対象にし、既に入力のある枠は上書きしない。
// 同じ枠に複数の予定が重なる場合は、開始時刻順にカンマ区切りで全件入れる。
function applyEvents(section, events) {
  const timed = events
    .filter((ev) => !ev.allDay) // 終日予定は時間枠に対応しないためスキップ
    .map((ev) => ({
      summary: EVENT_RENAMES[ev.summary] ?? ev.summary,
      start: isoToMinutes(ev.start),
      end: isoToMinutes(ev.end),
    }))
    // コア時間終了（19:00）以降に始まる予定は個人的なものなので反映しない。
    // 19:00 をまたぐ仕事の予定（18:30 開始など）は残す。
    .filter((ev) => ev.start < CORE_END);
  let filled = 0;
  for (const row of section.querySelectorAll(".slot")) {
    const task = row.querySelector(".task");
    if (task.value.trim()) continue;
    const slotStart = slotToMinutes(row.dataset.slot);
    const slotEnd = slotStart + 30;
    const names = timed
      .filter((ev) => ev.start < slotEnd && ev.end > slotStart)
      .map((ev) => ev.summary);
    if (names.length) {
      task.value = names.join(", ");
      filled++;
    }
  }
  return filled;
}

document.getElementById("fetch-calendar").addEventListener("click", async () => {
  setStatus("カレンダー取得中…");
  try {
    // 「あした〜5日後」の各列は nextWorkday が土日・祝日をスキップした営業日を指すので、
    // その dataset.date をそのまま使えば祝日分は取得対象に入らない。
    // きょうの予定は「きょうの実績」列に流し込む（「昨日たてた予定」は閲覧専用のため除外）。
    const targets = sections.filter((s) => !isReadonlySection(s));
    const results = await Promise.all(
      targets.map(async (section) => {
        const res = await fetch(`/api/calendar?date=${section.dataset.date}`);
        return { section, ok: res.ok, json: await res.json() };
      }),
    );
    const failed = results.find((r) => !r.ok);
    if (failed) {
      setStatus(failed.json.error ?? "カレンダー取得に失敗しました", true);
      return;
    }
    let filled = 0;
    for (const { section, json } of results) {
      filled += applyEvents(section, json.events);
    }
    if (filled > 0) scheduleSave();
    setStatus(`カレンダー取得: ${filled}枠を埋めました`);
  } catch {
    setStatus("カレンダー取得に失敗しました", true);
  }
});

setDate(today()).then(focusFirstEmpty);
