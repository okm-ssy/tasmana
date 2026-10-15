import { DAY_START, DAY_END, SLOTS, slotToMinutes } from "./time.js";
import { slotDividerClasses, createSlotButton, appendEndTime } from "./slots.js";
import { flash, setStatus } from "./ui.js";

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

// 予定のレーンの幅。予定（plans）を渡したときだけ、右側にこの割合のレーンを取る
const PLAN_LANE = 0.3;

// Claude 履歴を実績へコピーする → は、30分枠のうちこの分数以上を覆うラベルにだけ出す
const HISTORY_COPY_MINUTES = 20;

// slotStart から30分の枠を HISTORY_COPY_MINUTES 以上覆うラベルを、覆い始めた順に返す。
// 発言の間があくと同じ作業でも予定が細切れになるので、ラベルごとに足して測る。
// 並列のセッションで同じラベルの予定が重なっても二重に数えないよう、1分ずつ数える
function coveringLabels(items, slotStart) {
  const minutes = new Map(); // ラベル → 覆っている分数
  for (let m = slotStart; m < slotStart + 30; m++) {
    const labels = new Set(items.filter((item) => item.start <= m && m < item.end).map((item) => item.event.label));
    for (const label of labels) minutes.set(label, (minutes.get(label) ?? 0) + 1);
  }
  return [...minutes].filter(([, count]) => count >= HISTORY_COPY_MINUTES).map(([label]) => label);
}

// "HH:MM" の予定を、表示範囲に収めた分の値にする。表示範囲の外の予定は null
function toMinutes(event) {
  const start = Math.max(slotToMinutes(event.start), DAY_START);
  // 1分に満たない予定も見えるよう、最低1分ぶんの高さにする
  const end = Math.min(Math.max(slotToMinutes(event.end), start + 1), DAY_END);
  return start < end ? { event, start, end } : null;
}

// 隣り合う予定の枠線が重ならないよう、幅と高さを EVENT_GAP ずつ縮めて、右と下にすき間を空ける。
// 1分だけの予定も消えないよう、高さは 1px 残す
const EVENT_GAP = "1px";

function createEventElement({ start, end }, className, left, width) {
  const el = document.createElement("div");
  el.className = className;
  el.style.top = `${((start - DAY_START) / SPAN) * 100}%`;
  el.style.height = `max(calc(${((end - start) / SPAN) * 100}% - ${EVENT_GAP}), 1px)`;
  el.style.left = `${left * 100}%`;
  el.style.width = `calc(${width * 100}% - ${EVENT_GAP})`;
  return el;
}

// time の高さに引く横線 { time: "HH:MM", className, title }。位置は親の高さに対する割合で決める。表示範囲の外なら null
export function createLine({ time, className, title }) {
  const minutes = slotToMinutes(time);
  if (minutes < DAY_START || minutes > DAY_END) return null;
  const line = document.createElement("div");
  line.className = `cal-line ${className}`;
  line.style.top = `${((minutes - DAY_START) / SPAN) * 100}%`;
  line.title = title;
  return line;
}

// events は Claude 履歴の予定 { start: "HH:MM", end: "HH:MM", label, project, branch, sessionId }[]。
// plans は昨日たてた予定 { start, end, label }[]。渡すと右側の予定のレーンに出す。
// onCopy(枠の開始時刻, text) を渡すと、実績へコピーする → ボタンを予定の中に出し、押したら呼ぶ。
// → は、予定の30分枠ごとと、Claude 履歴が HISTORY_COPY_MINUTES 以上を覆う30分枠のラベルごとに出す。
// lines は時刻に引く横線 { time: "HH:MM", className, title, overPlans }[]（現在時刻や要約した時刻）。
// 線は履歴の幅に引き、overPlans が true の線だけ予定のレーンまで伸ばす
export function renderDayCalendar(container, { events = [], plans, onCopy, lines = [] } = {}) {
  container.classList.add("day-calendar");

  const rows = SLOTS.map((start) => {
    const row = document.createElement("div");
    row.classList.add("cal-slot", ...slotDividerClasses(start));
    row.innerHTML = `<span class="time">${start}</span>`;
    return row;
  });
  appendEndTime(rows.at(-1));

  // 予定の中に置く、実績へコピーする → ボタン。top は予定の上端からの割合
  const createCopyButton = (slot, text, title, top) => {
    const copy = createSlotButton("→", title);
    copy.style.top = `calc(${top * 100}% + 2px)`;
    copy.addEventListener("click", () => {
      onCopy(slot, text);
      flash(copy, "✓");
    });
    return copy;
  };

  const planElements = (plans ?? []).map(toMinutes).filter(Boolean).map((item) => {
    const el = createEventElement(item, "cal-event plan", 1 - PLAN_LANE, PLAN_LANE);
    el.textContent = item.event.label;
    el.title = `昨日たてた予定\n${item.event.label}\n${item.event.start}〜${item.event.end}`;
    // 予定は30分枠をまとめたものなので、→ はまとめた枠ごとに、その枠の高さの位置に出す
    if (onCopy) {
      const slots = SLOTS.filter((slot) => slot >= item.event.start && slot < item.event.end);
      el.append(
        ...slots.map((slot, i) =>
          createCopyButton(slot, item.event.label, "この枠の予定をきょうの実績へコピー", i / slots.length),
        ),
      );
    }
    return el;
  });

  // 履歴は、予定のレーンを除いた残りの幅に並べる
  const historyWidth = plans ? 1 - PLAN_LANE : 1;
  const laidOut = layout(events.map(toMinutes).filter(Boolean)); // 開始時刻順に並んでいる
  const hues = new Map();
  for (const { event } of laidOut) {
    if (!hues.has(event.label)) hues.set(event.label, PALETTE[hues.size % PALETTE.length]);
  }
  const historyElements = laidOut.map((item) => {
    const { event, col, cols } = item;
    const el = createEventElement(item, "cal-event", (col / cols) * historyWidth, historyWidth / cols);
    el.style.setProperty("--hue", hues.get(event.label));
    el.textContent = event.label;
    // 細くて文字が読めない予定も、ホバーで中身がわかるようにする
    el.title = [
      event.label,
      `${event.start}〜${event.end}`,
      event.project && `📁 ${event.project}`,
      event.branch && `🌿 ${event.branch}`, // git 管理外のディレクトリではブランチが空
      // その会話に claude --resume で戻れるよう、セッションの ID も出す
      event.sessionId && `💬 ${event.sessionId}`,
      event.sessionId && "クリックで claude --resume をコピー",
    ].filter(Boolean).join("\n");
    // クリックで、その会話に戻るコマンドをコピーする。
    // 中の → は実績へのコピーなので除く。flash は中の → ごと文字を差し替えてしまうので、結果はステータスに出す
    if (event.sessionId) {
      el.classList.add("resumable");
      el.addEventListener("click", async (e) => {
        if (e.target.closest(".slot-btn")) return;
        const command = `claude --resume ${event.sessionId}`;
        await navigator.clipboard.writeText(command);
        setStatus(`コピーしました: ${command}`);
      });
    }
    return el;
  });

  // 枠を HISTORY_COPY_MINUTES 以上覆うラベルごとに、そのラベルの予定のうち枠といちばん長く重なる予定の中に → を出す。
  // 押すと、そのラベルを実績へ入れる。並列のセッションで複数のラベルが覆う枠では、それぞれの予定に出る
  if (onCopy) {
    for (const slot of SLOTS) {
      const slotStart = slotToMinutes(slot);
      const overlap = (item) => Math.min(item.end, slotStart + 30) - Math.max(item.start, slotStart);
      for (const label of coveringLabels(laidOut, slotStart)) {
        const index = laidOut.reduce(
          (best, item, i) => (item.event.label === label && (best < 0 || overlap(item) > overlap(laidOut[best])) ? i : best),
          -1,
        );
        const item = laidOut[index];
        const top = (Math.max(item.start, slotStart) - item.start) / (item.end - item.start);
        historyElements[index].append(createCopyButton(slot, label, "この枠の Claude 履歴をきょうの実績へコピー", top));
      }
    }
  }

  const lineElements = lines
    .map((spec) => {
      const line = createLine(spec);
      if (line) line.style.right = spec.overPlans ? "0" : `${(1 - historyWidth) * 100}%`;
      return line;
    })
    .filter(Boolean);

  const eventLayer = document.createElement("div");
  eventLayer.className = "cal-events";
  eventLayer.append(...planElements, ...historyElements, ...lineElements);
  container.replaceChildren(...rows, eventLayer);
}
