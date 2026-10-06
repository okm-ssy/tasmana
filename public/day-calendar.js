import { DAY_START, DAY_END, SLOTS, slotToMinutes, slotRange } from "./time.js";
import { slotDividerClasses } from "./slots.js";

// Google カレンダーの日表示のように、予定を時刻の位置に並べる。
// 背景には 30分枠の列と同じ高さ・同じ区切りの行を並べ（時刻は各行の右上に小さく出す）、
// 予定はその上の層（.cal-events）に置く。
// 予定の位置と高さは表示範囲（DAY_START〜DAY_END）に対する割合で決めるので、
// 行の高さを 30分枠の列と揃えれば、同じ時刻が同じ高さに来る。

const SPAN = DAY_END - DAY_START;

// 予定の色（色相）のリスト。隣り合う色が見分けやすい順に並べる。
// ラベルがその日に最初に出てきた順に割り当て、使い切ったら先頭に戻る
const PALETTE = [210, 140, 25, 280, 350, 175, 50, 320];

// 時間が重なる予定を横に並べる。各予定に col（何列目か）と cols（重なりのまとまりの列数）を足す
function layout(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  let group = [];
  let columnEnds = []; // 各列に最後に置いた予定の終了時刻
  let groupEnd = -Infinity;
  const closeGroup = () => {
    for (const item of group) item.cols = columnEnds.length;
    group = [];
    columnEnds = [];
  };
  for (const item of sorted) {
    // どの予定とも重ならなくなったら、そこでまとまりを閉じる
    if (item.start >= groupEnd) closeGroup();
    let col = columnEnds.findIndex((end) => end <= item.start);
    if (col === -1) col = columnEnds.length;
    columnEnds[col] = item.end;
    item.col = col;
    group.push(item);
    groupEnd = Math.max(groupEnd, item.end);
  }
  closeGroup();
  return sorted;
}

// 予定のレーンの幅。予定（plans）を渡したときだけ、左側にこの割合のレーンを取る
const PLAN_LANE = 0.3;

// "HH:MM" の予定を、表示範囲に収めた分の値にする。表示範囲の外の予定は null
function toMinutes(event) {
  const start = Math.max(slotToMinutes(event.start), DAY_START);
  // 1分に満たない予定も見えるよう、最低1分ぶんの高さにする
  const end = Math.min(Math.max(slotToMinutes(event.end), start + 1), DAY_END);
  return start < end ? { event, start, end } : null;
}

function createEventElement({ start, end }, className, left, width) {
  const el = document.createElement("div");
  el.className = className;
  el.style.top = `${((start - DAY_START) / SPAN) * 100}%`;
  el.style.height = `${((end - start) / SPAN) * 100}%`;
  el.style.left = `${left * 100}%`;
  el.style.width = `${width * 100}%`;
  return el;
}

// events は Claude 履歴の予定 { start: "HH:MM", end: "HH:MM", label, project, branch }[]。
// plans は昨日たてた予定 { start, end, label }[]。渡すと左側の予定のレーンに出す。
// lines は時刻に引く横線 { time: "HH:MM", className, title }[]（現在時刻や要約した時刻）
export function renderDayCalendar(container, { events = [], plans, lines = [] } = {}) {
  container.classList.add("day-calendar");

  const rows = SLOTS.map((start) => {
    const row = document.createElement("div");
    row.classList.add("cal-slot", ...slotDividerClasses(start));
    row.innerHTML = `<span class="time">${slotRange(start)}</span>`;
    return row;
  });

  const planElements = (plans ?? []).map(toMinutes).filter(Boolean).map((item) => {
    const el = createEventElement(item, "cal-event plan", 0, PLAN_LANE);
    el.textContent = item.event.label;
    el.title = `昨日たてた予定\n${item.event.label}\n${item.event.start}〜${item.event.end}`;
    return el;
  });

  // 履歴は、予定のレーンを除いた残りの幅に並べる
  const historyLeft = plans ? PLAN_LANE : 0;
  const historyWidth = 1 - historyLeft;
  const laidOut = layout(events.map(toMinutes).filter(Boolean)); // 開始時刻順に並んでいる
  const hues = new Map();
  for (const { event } of laidOut) {
    if (!hues.has(event.label)) hues.set(event.label, PALETTE[hues.size % PALETTE.length]);
  }
  const historyElements = laidOut.map((item) => {
    const { event, col, cols } = item;
    const el = createEventElement(item, "cal-event", historyLeft + (col / cols) * historyWidth, historyWidth / cols);
    el.style.setProperty("--hue", hues.get(event.label));
    el.textContent = event.label;
    // 細くて文字が読めない予定も、ホバーで中身がわかるようにする
    el.title = [
      event.label,
      `${event.start}〜${event.end}`,
      event.project && `📁 ${event.project}`,
      event.branch && `🌿 ${event.branch}`, // git 管理外のディレクトリではブランチが空
    ].filter(Boolean).join("\n");
    return el;
  });

  const lineElements = lines
    .filter(({ time }) => slotToMinutes(time) >= DAY_START && slotToMinutes(time) <= DAY_END)
    .map(({ time, className, title }) => {
      const line = document.createElement("div");
      line.className = `cal-line ${className}`;
      line.style.top = `${((slotToMinutes(time) - DAY_START) / SPAN) * 100}%`;
      line.title = title;
      return line;
    });

  const eventLayer = document.createElement("div");
  eventLayer.className = "cal-events";
  eventLayer.append(...planElements, ...historyElements, ...lineElements);
  container.replaceChildren(...rows, eventLayer);
}
