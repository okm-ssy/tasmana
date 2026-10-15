import { addDays, shortDate, today } from "./time.js";
import { fetchDay, putDay } from "./day-api.js";
import { bindDateNav } from "./date-nav.js";
import { setStatus } from "./ui.js";
import { renderSlots, appendEndTime, addCopyUpButtons, collect, fill, createAutoSave } from "./slots.js";
import { fetchHistory, renderHistory, summarize, updateSummarizeButton } from "./claude-history.js";
import { fillFromCalendar } from "./calendar-fill.js";
import { createDayPanel } from "./day-panel.js";
import { openDayEditor } from "./day-editor.js";

// 上段に今日の入力パネル（Claude 履歴と予定・実績・あしたの予定）、下段に表示中の週の月〜金を並べるページ。
// 下段は今日までの日が Claude 履歴のカレンダー、あした以降の日が予定の列（予実ページと同じ30分枠）。
// 過去の予定は書き換えないので、今日までの日には予定の列を出さない。◀ ▶ で動くのは下段だけ。
// 下段のカレンダーの「編集」から、その日の入力パネルをダイアログで開く

const dateInput = document.getElementById("date");
const main = document.querySelector("main");

// 同じ日の予定を出している列（上段の「あしたの予定」と下段の予定の列）へ、編集した内容をすぐ写す
function mirrorPlan(source) {
  if (source.dataset.field !== "plan") return;
  const entries = collect(source);
  for (const section of main.querySelectorAll('section[data-field="plan"]')) {
    if (section !== source && section.dataset.date === source.dataset.date) fill(section, entries);
  }
}

// 上段: 今日の入力パネル
// 「要約する」で今日の要約を作り直したら、下段の今日のカレンダーも描き直す
const todayPanel = createDayPanel(document.getElementById("today-panel"), {
  onEdit: mirrorPlan,
  onSummarized: (date, history) => showSummary(date, history),
});

function createSection(className, headButtons, body) {
  const section = document.createElement("section");
  section.className = className;
  section.innerHTML = `<div class="section-head"><h2></h2>${headButtons}</div>${body}`;
  main.append(section);
  return section;
}

// 下段の予定の列は、それぞれの日付へ保存する（送らないフィールドはサーバー側で保持される）。
// 日付のない列（今日までの曜日の分）は見せていないので保存しない
const autoSave = createAutoSave(() =>
  Promise.all(planColumns.filter((day) => day.date).map((day) => putDay(day.date, { plan: collect(day.section) }))),
);

// date の入力ダイアログを開き、閉じたら読み直す
async function editDay(date) {
  // 編集中の内容を先に保存しておく（ダイアログでも同じ日の実績や予定を編集しうるため）
  await Promise.all([autoSave.flush(), todayPanel.flush()]);
  await openDayEditor(date);
  // ダイアログの中で要約や実績・予定を変えていることがあるので、閉じたら読み直す
  await load();
}

// Claude 履歴のカレンダーの列。
// 「要約する」は5列に並ぶので、今日の日付の青いバッジが埋もれないよう青くない普通のボタンにする
function createHistoryColumn() {
  const section = createSection(
    "week-day",
    `<button class="edit">編集</button><button class="summarize">要約する</button>`,
    `<div class="calendar"></div>`,
  );
  const day = {
    date: null,
    history: { events: [] }, // 現在時刻の線を動かすときに描き直す要約
    section,
    heading: section.querySelector("h2"),
    calendar: section.querySelector(".calendar"),
    summarizeButton: section.querySelector(".summarize"),
  };
  section.querySelector(".edit").addEventListener("click", () => editDay(day.date));
  day.summarizeButton.addEventListener("click", async () => {
    const date = day.date;
    const history = await summarize(date, day.summarizeButton);
    // 待っている間に週を切り替えていたら、切り替え先の表示を残す
    if (history) showSummary(date, history);
  });
  return day;
}

function show(day, history) {
  day.history = history;
  renderHistory(day.calendar, history, day.date);
}

// 作り直した date の要約を、その日を出している上段と下段のカレンダーに出す
function showSummary(date, history) {
  if (date === today()) todayPanel.showHistory(history);
  for (const { history: day } of weekColumns) {
    if (day.date === date && !day.section.hidden) show(day, history);
  }
}

// 予定の列。予実ページの予定の列と同じく、入力すると自動保存する
function createPlanColumn(index) {
  const section = createSection(
    "week-plan",
    `<button class="mark-holiday"></button>`,
    `<div class="slots"></div>`,
  );
  section.dataset.field = "plan";
  section.dataset.offset = String(index);
  const onInput = () => {
    mirrorPlan(section);
    autoSave.schedule();
  };
  renderSlots(section, onInput);
  appendEndTime(section.querySelector(".slot:last-child"));
  addCopyUpButtons(section, onInput);

  const day = {
    date: null,
    holiday: false,
    section,
    heading: section.querySelector("h2"),
    holidayButton: section.querySelector(".mark-holiday"),
  };
  // 祝日にする / 解除する。祝日にした日は、入力パネルの「あしたの予定」などで飛ばされる
  day.holidayButton.addEventListener("click", async () => {
    await autoSave.flush();
    await putDay(day.date, { holiday: !day.holiday });
    await load();
  });
  return day;
}

function fillPlanColumn(day, data) {
  day.holiday = Boolean(data.holiday);
  fill(day.section, data.plan ?? {});
  day.heading.textContent = shortDate(day.date);
  day.holidayButton.textContent = day.holiday ? "祝日を解除" : "祝日にする";
  day.section.classList.toggle("holiday", day.holiday);
}

// 下段: 表示中の週の月〜金。今日までの曜日は Claude 履歴のカレンダー、あした以降の曜日は予定の列を見せる。
// 曜日ごとに両方を作っておき、load で日付に合わせてどちらかを見せる
const weekColumns = Array.from({ length: 5 }, (_, i) => ({
  history: createHistoryColumn(),
  plan: createPlanColumn(i),
}));
const planColumns = weekColumns.map(({ plan }) => plan);

setInterval(() => weekColumns.forEach(({ history }) => show(history, history.history)), 60 * 1000);

// dateStr を含む週の月曜。日曜は前の週（月曜はじまり）に含める
const mondayOf = (dateStr) => {
  const weekday = new Date(dateStr + "T00:00:00").getDay();
  return addDays(dateStr, weekday === 0 ? -6 : 1 - weekday);
};

async function load() {
  // 週を切り替える前に、編集中の予定を旧日付で確定させる
  await autoSave.flush();
  const monday = mondayOf(dateInput.value);
  const todayDate = today();
  weekColumns.forEach(({ history, plan }, i) => {
    const date = addDays(monday, i);
    const future = date > todayDate;
    history.section.hidden = future;
    history.section.classList.toggle("today", date === todayDate);
    plan.section.hidden = !future;
    history.date = date;
    history.heading.textContent = shortDate(date);
    updateSummarizeButton(history.summarizeButton, date);
    plan.date = future ? date : null;
    // 予定取得（calendar-fill.js）と、上段との写し合い（mirrorPlan）は dataset.date で日付を見る
    if (future) plan.section.dataset.date = date;
    else delete plan.section.dataset.date;
  });

  const shownHistories = weekColumns.map(({ history }) => history).filter((day) => !day.section.hidden);
  // 祝日は今日までの日のカレンダーにも出すので、予定の列だけでなく5日分とも読む
  const [histories, days] = await Promise.all([
    Promise.all(shownHistories.map((day) => fetchHistory(day.date))),
    Promise.all(weekColumns.map(({ history }) => fetchDay(history.date))),
    todayPanel.open(todayDate), // 上段はいつも今日
  ]);
  shownHistories.forEach((day, i) => show(day, histories[i]));
  weekColumns.forEach(({ history, plan }, i) => {
    history.section.classList.toggle("holiday", Boolean(days[i].holiday));
    if (plan.date) fillPlanColumn(plan, days[i]);
  });
  setStatus("");
}

// 上段の実績・あしたの予定と、下段で見えている予定の列の空き枠に、Google カレンダーの予定を入れる
document.getElementById("fetch-calendar").addEventListener("click", () =>
  fillFromCalendar(
    [...todayPanel.sections, ...planColumns.filter((day) => day.date).map((day) => day.section)],
    () => {
      todayPanel.schedule();
      autoSave.schedule();
    },
  ),
);

// ◀ ▶ は1週間ずつ動く
const setDate = bindDateNav(load, async (dateStr, step) => addDays(dateStr, step * 7));
setDate(today());
