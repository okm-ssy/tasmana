import { DAY_START, DAY_END, SLOTS, slotToMinutes, slotRange } from "./time.js";
import { slotDividerClasses } from "./slots.js";

// Google カレンダーの日表示のように、予定を時刻の位置に並べる。
// 背景には 30分枠の列と同じ高さ・同じ区切り・同じ時刻表示の行を並べ、
// 予定は時刻の欄を除いた右側の層（.cal-events）に置く。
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

// events は { start: "HH:MM", end: "HH:MM", label, project, branch }[]。
// lines は時刻に引く横線 { time: "HH:MM", className, title }[]（現在時刻や要約した時刻）
export function renderDayCalendar(container, events, lines = []) {
  const items = events
    .map((event) => {
      const start = Math.max(slotToMinutes(event.start), DAY_START);
      // 1分に満たない予定も見えるよう、最低1分ぶんの高さにする
      const end = Math.min(Math.max(slotToMinutes(event.end), start + 1), DAY_END);
      return { event, start, end };
    })
    .filter((item) => item.start < item.end); // 表示範囲の外の予定は出さない

  const rows = SLOTS.map((start) => {
    const row = document.createElement("div");
    row.classList.add("cal-slot", ...slotDividerClasses(start));
    row.innerHTML = `<span class="time">${slotRange(start)}</span>`;
    return row;
  });
  const laidOut = layout(items); // 開始時刻順に並んでいる
  const hues = new Map();
  for (const { event } of laidOut) {
    if (!hues.has(event.label)) hues.set(event.label, PALETTE[hues.size % PALETTE.length]);
  }

  const eventLayer = document.createElement("div");
  eventLayer.className = "cal-events";
  eventLayer.append(
    ...laidOut.map(({ event, start, end, col, cols }) => {
      const el = document.createElement("div");
      el.className = "cal-event";
      el.style.top = `${((start - DAY_START) / SPAN) * 100}%`;
      el.style.height = `${((end - start) / SPAN) * 100}%`;
      el.style.left = `${(col / cols) * 100}%`;
      el.style.width = `${100 / cols}%`;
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
    }),
  );
  for (const { time, className, title } of lines) {
    const minutes = slotToMinutes(time);
    if (minutes < DAY_START || minutes > DAY_END) continue;
    const line = document.createElement("div");
    line.className = `cal-line ${className}`;
    line.style.top = `${((minutes - DAY_START) / SPAN) * 100}%`;
    line.title = title;
    eventLayer.append(line);
  }
  container.replaceChildren(...rows, eventLayer);
}
