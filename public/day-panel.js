import { addDays, shortDate, weekday, monthDay } from "./time.js";
import { fetchDay, putDay, nextWorkday } from "./day-api.js";
import { renderSlots, appendEndTime, addCopyUpButtons, addForwardButtons, collect, fill, slotBlocks, bindCopyButton, createAutoSave } from "./slots.js";
import { fetchHistory, renderHistory, nowLine, summarize, updateSummarizeButton } from "./claude-history.js";
import { createLine } from "./day-calendar.js";

// 1日分の入力パネル。左から「その日の Claude 履歴と予定」のカレンダー、その日の実績、次の営業日の予定を
// 同じ時間軸で並べる。実績と予定は予実ページと同じ data/todoYYYYMM.json に保存する。
// 週の画面の上段（今日）と、入力ダイアログ（任意の日）で使う

const template = `
  <section>
    <div class="section-head">
      <h2>Claude 履歴と予定</h2>
      <button class="primary summarize">要約する</button>
    </div>
    <div class="calendar"></div>
  </section>
  <section data-field="actual" data-offset="0">
    <div class="section-head">
      <h2>きょうの実績<span class="day-label"></span></h2>
      <button class="primary copy">コピー</button>
    </div>
    <div class="slots"></div>
  </section>
  <section data-field="plan" data-offset="1">
    <div class="section-head">
      <h2><span class="title"></span><span class="day-label"></span></h2>
      <button class="primary copy">コピー</button>
    </div>
    <div class="slots"></div>
  </section>`;

// root の中にパネルを作る。
// onEdit(section) は入力のたびに呼ぶ（同じ日を出しているほかの列へ写すため）。
// onSummarized(date, summary) は「要約する」で要約を作り直したときに呼ぶ（同じ日を出しているほかのカレンダーを描き直すため）。
// 実績と予定の列は dataset.date に保存先の日付を持つ（予定取得もこの日付で取りに行く）
export function createDayPanel(root, { onEdit = () => {}, onSummarized = () => {} } = {}) {
  root.classList.add("day-panel");
  root.innerHTML = template;
  const calendar = root.querySelector(".calendar");
  const actualSection = root.querySelector('section[data-field="actual"]');
  const planSection = root.querySelector('section[data-field="plan"]');
  const summarizeButton = root.querySelector(".summarize");

  let date = null; // 開いている日
  let plans = [];  // その日の予定（昨日たてた予定）。カレンダーの予定のレーンに出す
  let history = { events: [] };

  // 実績は開いた日へ、予定は次の営業日へ保存する（送らないフィールドはサーバー側で保持される）
  const autoSave = createAutoSave(() =>
    Promise.all([
      putDay(actualSection.dataset.date, { actual: collect(actualSection) }),
      putDay(planSection.dataset.date, { plan: collect(planSection) }),
    ]),
  );
  for (const section of [actualSection, planSection]) {
    const onInput = () => {
      onEdit(section);
      autoSave.schedule();
    };
    renderSlots(section, onInput);
    appendEndTime(section.querySelector(".slot:last-child"));
    addCopyUpButtons(section, onInput);
    bindCopyButton(section);
  }
  // 実績の枠を、あしたの予定の同じ枠へ流し込む → を足す。予実ページの → と同じ動き
  addForwardButtons(actualSection, planSection, "この枠の実績をあしたの予定へコピー", () => {
    onEdit(planSection);
    autoSave.schedule();
  });

  // カレンダーの → で、同じ30分枠の実績を予定や Claude 履歴の内容で上書きする。予実ページの → と同じ動き
  const copyToActual = (slot, text) => {
    actualSection.querySelector(`.slot[data-slot="${slot}"] .task`).value = text;
    autoSave.schedule();
  };
  // 実績の列にも、時刻の欄にだけ現在時刻の線を引く。入力欄には重ねない
  const actualSlots = actualSection.querySelector(".slots");
  const showCalendar = () => {
    if (!date) return;
    renderHistory(calendar, history, date, { plans, onCopy: copyToActual });
    actualSlots.querySelector(".cal-line")?.remove();
    const now = nowLine(date);
    const line = now && createLine(now);
    if (line) actualSlots.append(line);
  };
  // 現在時刻の線を動かす
  setInterval(showCalendar, 60 * 1000);

  summarizeButton.addEventListener("click", async () => {
    const summarizedDate = date;
    const summary = await summarize(summarizedDate, summarizeButton);
    if (!summary) return;
    // 待っている間に別の日を開いていたら、そちらの表示を残す
    if (summarizedDate === date) {
      history = summary;
      showCalendar();
    }
    onSummarized(summarizedDate, summary);
  });

  return {
    sections: [actualSection, planSection],
    schedule: autoSave.schedule,
    flush: autoSave.flush,
    showHistory(summary) {
      history = summary;
      showCalendar();
    },
    // dateStr の日を開く。開いていた日の編集中の内容は先に保存する
    async open(dateStr) {
      await autoSave.flush();
      date = dateStr;
      const [day, next, summary] = await Promise.all([fetchDay(date), nextWorkday(date), fetchHistory(date)]);
      actualSection.dataset.date = date;
      planSection.dataset.date = next.date;
      plans = slotBlocks(day.plan ?? {});
      history = summary;

      actualSection.querySelector(".day-label").textContent = shortDate(date);
      // 土日や祝日を飛ばして翌日でない日を指すときは、見出しを「あした」ではなく曜日にする。
      // 金曜に開くと月曜の予定になるので、月曜が祝日なのに祝日にし忘れていても、見出しの曜日で気づけるようにする
      const tomorrow = next.date === addDays(date, 1);
      planSection.querySelector(".title").textContent = tomorrow ? "あしたの予定" : `${weekday(next.date)}曜の予定`;
      planSection.querySelector(".day-label").textContent = tomorrow ? shortDate(next.date) : monthDay(next.date);
      fill(actualSection, day.actual ?? {});
      fill(planSection, next.day.plan ?? {});
      updateSummarizeButton(summarizeButton, date);
      showCalendar();
    },
  };
}
