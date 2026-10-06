import { shortDate, slotToMinutes, slotRange } from "./time.js";
import { fetchDay, putDay, nextWorkday } from "./day-api.js";
import { renderSlots, addCopyUpButtons, collect, fill, slotSuggestions, slotBlocks, bindCopyButton, createAutoSave } from "./slots.js";
import { setStatus } from "./ui.js";
import { fetchHistory, renderHistory, summarize, updateSummarizeButton } from "./claude-history.js";

// 1日分の入力パネル。左から「その日の予定と Claude 履歴」のカレンダー、その日の実績、次の営業日の予定を
// 同じ時間軸で並べる。実績と予定は予実ページと同じ data/todoYYYYMM.json に保存する。
// 週の画面の上段（今日）と、入力ダイアログ（任意の日）で使う

const template = `
  <section>
    <div class="section-head">
      <h2>予定と Claude 履歴</h2>
      <button class="primary summarize">要約する</button>
      <button class="apply-summary" title="Claude 履歴を30分枠にまとめて、きょうの実績の空いている枠に入れる。入れる枠は選べる">要約を反映 →</button>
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
      <h2>あしたの予定<span class="day-label"></span></h2>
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
    addCopyUpButtons(section, onInput);
    bindCopyButton(section);
  }

  const showCalendar = () => {
    if (date) renderHistory(calendar, history, date, plans);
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

  // Claude 履歴の要約を30分枠にまとめて、実績の枠に入れる。
  // 並列のセッションで重なったラベルはカンマ区切りで全部入れ、1分だけのやり取りなど重なりが短いものは入れない。
  // 入れる前に枠の一覧を出し、枠ごとに入れるかどうかを選べるようにする。選んだ枠は入力済みでも上書きする
  const MIN_OVERLAP_MINUTES = 5;
  const chooser = createApplyChooser();
  root.querySelector(".apply-summary").addEventListener("click", async () => {
    const items = history.events.map((event) => ({
      label: event.label,
      start: slotToMinutes(event.start),
      end: slotToMinutes(event.end),
    }));
    const suggestions = slotSuggestions(actualSection, items, { minOverlap: MIN_OVERLAP_MINUTES, includeFilled: true });
    if (suggestions.length === 0) {
      setStatus("要約を反映: 実績と違う内容になる枠がありません");
      return;
    }
    const chosen = await chooser.choose(suggestions);
    for (const { row, text } of chosen) row.querySelector(".task").value = text;
    if (chosen.length > 0) autoSave.schedule();
    setStatus(`要約を反映: ${chosen.length}枠を埋めました`);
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
      planSection.querySelector(".day-label").textContent = shortDate(next.date);
      fill(actualSection, day.actual ?? {});
      fill(planSection, next.day.plan ?? {});
      updateSummarizeButton(summarizeButton, date);
      showCalendar();
    },
  };
}

// 「要約を反映」で入れる枠を選ぶダイアログ。入力パネルがダイアログの中にあっても上に重なって出るよう、body の直下に置く
function createApplyChooser() {
  const dialog = document.createElement("dialog");
  dialog.className = "apply-chooser";
  dialog.innerHTML = `
    <form method="dialog">
      <h3>きょうの実績に反映する候補</h3>
      <ul class="choices"></ul>
      <div class="actions">
        <button value="cancel">やめる</button>
        <button value="apply" class="primary">反映</button>
      </div>
    </form>`;
  document.body.append(dialog);
  const list = dialog.querySelector(".choices");

  // 枠1つ分の行。左に今の内容、右に候補の札を矢印でつないで出す。札はそれぞれ選べる
  function createChoice({ row, labels, current }) {
    const item = document.createElement("li");
    item.innerHTML = `
      <span class="time">${slotRange(row.dataset.slot)}</span>
      <span class="current"></span>
      <span class="arrow">→</span>
      <span class="candidates"></span>`;
    // ラベルや実績は入力された文字列なので HTML として扱わない
    const currentEl = item.querySelector(".current");
    currentEl.textContent = current || "空き";
    currentEl.classList.toggle("empty", !current);
    item.querySelector(".candidates").append(
      ...labels.map((label) => {
        const chip = document.createElement("label");
        chip.className = "chip";
        chip.innerHTML = `<input type="checkbox"><span></span>`;
        chip.querySelector("span").textContent = label;
        return chip;
      }),
    );
    return item;
  }

  return {
    // suggestions（{ row, labels, current }[]）を何も選んでいない状態で出す。
    // 「反映」で閉じたら、候補を1つ以上選んだ枠について { row, text }（選んだ候補のカンマ区切り）を返す。やめたら空
    choose(suggestions) {
      const items = suggestions.map(createChoice);
      list.replaceChildren(...items);
      dialog.returnValue = "";
      dialog.showModal();
      return new Promise((resolve) => {
        dialog.addEventListener(
          "close",
          () => {
            if (dialog.returnValue !== "apply") return resolve([]);
            const chosen = suggestions.map(({ row, labels }, i) => {
              const checks = items[i].querySelectorAll("input");
              const picked = labels.filter((_, j) => checks[j].checked);
              return { row, text: picked.join(", ") };
            });
            resolve(chosen.filter(({ text }) => text));
          },
          { once: true },
        );
      });
    },
  };
}
