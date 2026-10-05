import { shortDate, today } from "./time.js";
import { fetchDay, putDay } from "./day-api.js";
import { bindDateNav } from "./date-nav.js";
import { setStatus, setWarning } from "./ui.js";
import { renderSlots, addCopyUpButtons, collect, fill, bindCopyButton, createAutoSave } from "./slots.js";
import { renderDayCalendar } from "./day-calendar.js";

// 左から Claude Code の会話履歴の要約、「きょうの実績」、「昨日たてた予定」（閲覧専用）を同じ時間軸で並べるページ

const dateInput = document.getElementById("date");
const actualSection = document.querySelector('section[data-field="actual"]');
const planSection = document.querySelector('section[data-field="plan"]');
const calendar = document.getElementById("calendar");
let currentDate = null; // 表示中データの所属日（保存は必ずこの日付に対して行う）

// 予実ページと同じ data/todoYYYYMM.json の actual を書き換える（plan は送らないので保持される）
const autoSave = createAutoSave(() => Promise.all([putDay(currentDate, { actual: collect(actualSection) })]));
renderSlots(actualSection, autoSave.schedule);
addCopyUpButtons(actualSection, autoSave.schedule);
bindCopyButton(actualSection);
// 昨日たてた予定は閲覧専用なので、入力も保存もしない
renderSlots(planSection, () => {});
bindCopyButton(planSection);

const fetchHistory = async (date) => (await fetch(`/api/history?date=${date}`)).json();

const toTime = (date) => date.toTimeString().slice(0, 5);
let shownHistory = { events: [] }; // 現在時刻の線を動かすときに描き直す要約

// 要約をカレンダーに出す。表示中の日付の中にあれば、要約した時刻（緑）と現在時刻（赤）に線を引く。
// 過去の日付を後から要約したときは、その日の記録はそろっているので要約した時刻の線は出さない
function showHistory(history) {
  shownHistory = history;
  const lines = [];
  const summarizedAt = history.generatedAt && new Date(history.generatedAt);
  if (summarizedAt && summarizedAt.toLocaleDateString("sv-SE") === currentDate) {
    lines.push({ time: toTime(summarizedAt), className: "summarized", title: `${toTime(summarizedAt)} に要約` });
  }
  if (currentDate === today()) {
    const now = toTime(new Date());
    lines.push({ time: now, className: "now", title: `現在 ${now}` });
  }
  renderDayCalendar(calendar, history.events, lines);
}
setInterval(() => showHistory(shownHistory), 60 * 1000);

async function load() {
  // 日付を切り替える前に、編集中の保存を旧日付で確定させる
  await autoSave.flush();
  currentDate = dateInput.value;
  const [day, history] = await Promise.all([fetchDay(currentDate), fetchHistory(currentDate)]);
  fill(actualSection, day.actual ?? {});
  fill(planSection, day.plan ?? {});
  for (const section of [actualSection, planSection]) {
    section.querySelector(".day-label").textContent = shortDate(currentDate);
  }
  showHistory(history);
  setStatus("");
}

// 表示中の日付の要約を作り直す。claude -p を待つので数十秒かかる
const summarizeButton = document.getElementById("summarize");
summarizeButton.addEventListener("click", async () => {
  const date = currentDate;
  summarizeButton.disabled = true; // 二重に走らせない
  setStatus("要約中… 数十秒かかります");
  try {
    const res = await fetch(`/api/history?date=${date}`, { method: "POST" });
    const json = await res.json();
    if (!res.ok) {
      setStatus(json.error ?? "要約に失敗しました", true);
      return;
    }
    // 待っている間に日付を切り替えていたら、切り替え先の表示を残す
    if (date === currentDate) showHistory(json);
    if (json.warnings.length > 0) {
      setWarning(`要約しました。Claude Code の履歴の形式が変わったかもしれません: ${json.warnings.join(" / ")}`);
    } else {
      setStatus(`要約しました: ${json.events.length}件`);
    }
  } catch {
    // サーバー停止などで fetch 自体が失敗した場合
    setStatus("要約に失敗しました", true);
  } finally {
    summarizeButton.disabled = false;
  }
});

const setDate = bindDateNav(load);
setDate(today());
