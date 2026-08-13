const DAY_START = 8 * 60;   // 8:00
const DAY_END = 22 * 60;    // 22:00
const CORE_START = 10 * 60; // 10:00 〜 これより前は入力時のみ出力
const CORE_END = 19 * 60;   // 19:00 〜 これ以降は入力時のみ出力

const minutesToLabel = (m) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

const SLOTS = [];
for (let m = DAY_START; m < DAY_END; m += 30) SLOTS.push(minutesToLabel(m));

const isCore = (start) => {
  const [h, mi] = start.split(":").map(Number);
  const m = h * 60 + mi;
  return m >= CORE_START && m < CORE_END;
};
const slotEnd = (start) => {
  const [h, mi] = start.split(":").map(Number);
  return minutesToLabel(h * 60 + mi + 30);
};

const addDays = (dateStr, days) => {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("sv-SE"); // YYYY-MM-DD（ローカル時刻基準）
};
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const shortDate = (dateStr) => {
  const [, m, d] = dateStr.split("-").map(Number);
  const w = WEEKDAYS[new Date(dateStr + "T00:00:00").getDay()];
  return `${m}/${d} (${w})`;
};
const isWeekend = (dateStr) => {
  const day = new Date(dateStr + "T00:00:00").getDay();
  return day === 0 || day === 6;
};

const fetchDay = async (date) => (await fetch(`/api/todo?date=${date}`)).json();
const putDay = (date, body) =>
  fetch(`/api/todo?date=${date}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// step 方向（+1/-1）に進んで最初の営業日（土日でも祝日でもない日）とそのデータを返す
async function nextWorkday(dateStr, step = 1) {
  let date = addDays(dateStr, step);
  for (; ;) {
    if (!isWeekend(date)) {
      const day = await fetchDay(date);
      if (!day.holiday) return { date, day };
    }
    date = addDays(date, step);
  }
}

const dateInput = document.getElementById("date");
const statusEl = document.getElementById("status");
const unmarkHolidayButton = document.getElementById("unmark-holiday");
const sections = [...document.querySelectorAll("section")];
let currentDate = null;  // 表示中データの所属日（保存は必ずこの日付に対して行う）
let saveTimer = null;

// 昨日たてた予定（当日の plan）は閲覧専用。修正は前営業日の「あしたの予定」から行う
const isReadonlySection = (s) => s.dataset.field === "plan" && s.dataset.offset === "0";
// 閲覧専用欄は input ではなく表示要素（p / span）なので、値の読み出し口を揃える
const fieldValue = (el) => el.value ?? el.textContent;

// 枠の内容をひとつ右の列へ流し込む「→」ボタンの対応表（コピー元の列 → コピー先の列）
const FORWARD_TARGETS = {
  plan0: { selector: 'section[data-field="actual"][data-offset="0"]', title: "この枠の予定をきょうの実績へコピー" },
  actual0: { selector: 'section[data-field="plan"][data-offset="1"]', title: "この枠の実績をあしたの予定へコピー" },
};

for (const section of sections) {
  const container = section.querySelector(".slots");
  const isReadonly = isReadonlySection(section);
  for (const start of SLOTS) {
    const row = document.createElement("div");
    row.className = "slot" + (isCore(start) ? "" : " optional");
    if (start === minutesToLabel(CORE_START) || start === minutesToLabel(CORE_END)) {
      row.classList.add("core-start");
    }
    row.innerHTML = `<span class="time">${start}~${slotEnd(start)}</span>`;
    row.dataset.slot = start;

    // 閲覧専用欄は入力しないので、input ではなく表示要素にする
    const task = document.createElement(isReadonly ? "p" : "input");
    task.className = "task";
    if (!isReadonly) {
      task.type = "text";
      task.name = `${section.dataset.field}${section.dataset.offset}-${start}`;
      task.addEventListener("input", scheduleSave);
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
      progress.addEventListener("input", scheduleSave);
      progress.addEventListener("change", () => {
        // 手入力の範囲外値を確定時に丸める
        if (progress.value !== "") {
          progress.value = Math.min(100, Math.max(0, Number(progress.value)));
          scheduleSave();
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

    // きょうの実績・あしたの予定の枠には、ひとつ上の枠の内容をコピーするボタン（同上）を足す
    const hasCopyUp =
      (section.dataset.field === "actual" && section.dataset.offset === "0") ||
      (section.dataset.field === "plan" && section.dataset.offset === "1");
    if (hasCopyUp) {
      const copyUp = document.createElement("button");
      copyUp.type = "button";
      copyUp.className = "slot-btn";
      copyUp.textContent = "〃";
      copyUp.title = "上をコピー";
      copyUp.tabIndex = -1; // Tab は入力欄だけを巡回させ、枠内ボタンには止めない
      // 先頭の枠には「上」がない。列内の入力欄の幅を揃えるため、ボタンは消さず場所だけ残す
      if (start === SLOTS[0]) copyUp.style.visibility = "hidden";
      copyUp.addEventListener("click", () => {
        task.value = row.previousElementSibling.querySelector(".task").value;
        scheduleSave();
        flash(copyUp, "✓");
      });
      row.appendChild(copyUp);
    }

    // 昨日たてた予定（閲覧専用）の枠だけ、クリップボードへのコピーを足す
    if (isReadonly) {
      const copyText = document.createElement("button");
      copyText.type = "button";
      copyText.className = "slot-btn";
      copyText.textContent = "⧉";
      copyText.title = "タスク文字列をコピー";
      copyText.tabIndex = -1;
      copyText.addEventListener("click", async () => {
        await navigator.clipboard.writeText(fieldValue(task));
        flash(copyText, "✓");
      });
      row.appendChild(copyText);
    }

    // ひとつ右の列（予定→実績 / 実績→あしたの予定）へ流し込むボタン
    const forward = FORWARD_TARGETS[`${section.dataset.field}${section.dataset.offset}`];
    if (forward) {
      const toNext = document.createElement("button");
      toNext.type = "button";
      toNext.className = "slot-btn";
      toNext.textContent = "→";
      toNext.title = forward.title;
      toNext.tabIndex = -1;
      toNext.addEventListener("click", () => {
        const targetRow = document.querySelector(`${forward.selector} .slot[data-slot="${start}"]`);
        targetRow.querySelector(".task").value = fieldValue(task);
        targetRow.querySelector(".progress").value = fieldValue(progress);
        scheduleSave();
        flash(toNext, "✓");
      });
      row.appendChild(toNext);
    }

    container.appendChild(row);
  }
}

// 保存形式は { text, progress? }。progress なしならキー自体を省く。
// 旧形式（文字列のみ）のデータも読めるようにしておく。
const normalizeEntry = (entry) =>
  typeof entry === "string" ? { text: entry } : (entry ?? { text: "" });

function collect(section) {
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

function fill(section, entries) {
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

const sectionsFor = (offset) =>
  sections.filter((s) => Number(s.dataset.offset) === offset);

async function load() {
  // 日付を切り替える前に、編集中の保存を旧日付で確定させる
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    await save();
  }
  currentDate = dateInput.value;
  const today = await fetchDay(currentDate);

  // currentDate を起点に、後続の営業日を5日分（あした〜5日後）たどる
  const upcoming = [];
  let cursor = currentDate;
  for (let i = 0; i < 5; i++) {
    const workday = await nextWorkday(cursor);
    upcoming.push(workday);
    cursor = workday.date;
  }

  for (const section of sectionsFor(0)) {
    const day = section.dataset.field === "plan" ? today.plan : today.actual;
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
  unmarkHolidayButton.hidden = !today.holiday;
  setStatus("");
}

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
}

// ボタンのラベルを一時的に差し替えて操作完了を知らせる
function flash(button, label) {
  const original = button.textContent;
  button.textContent = label;
  setTimeout(() => (button.textContent = original), 1000);
}

function scheduleSave() {
  setStatus("編集中…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 500);
}

async function save() {
  saveTimer = null;
  try {
    // 編集可能な各列を、それぞれの対象日付へ保存する。
    // 送らないフィールドはサーバー側で保持される（閲覧専用の「昨日たてた予定」は書き込まない）。
    const writes = sections
      .filter((section) => !isReadonlySection(section))
      .map((section) => putDay(section.dataset.date, { [section.dataset.field]: collect(section) }));
    const results = await Promise.all(writes);
    const ok = results.every((r) => r.ok);
    setStatus(ok ? "保存済み" : "保存に失敗しました", !ok);
  } catch {
    // サーバー停止などで fetch 自体が失敗した場合
    setStatus("保存に失敗しました", true);
  }
}

function buildText(section) {
  const entries = collect(section);
  const lines = [];
  for (const start of SLOTS) {
    const entry = entries[start];
    const text = entry?.text ?? "";
    if (isCore(start) || text) {
      const time = `${start}~${slotEnd(start)}`;
      let line = text ? `${time} | ${text}` : time;
      if (entry?.progress != null) line += ` (${entry.progress}%)`;
      lines.push(line);
    }
  }
  return lines.join("\n");
}

for (const section of sections) {
  const button = section.querySelector(".copy");
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(buildText(section));
    const original = button.textContent;
    button.textContent = "コピーしました";
    setTimeout(() => (button.textContent = original), 1500);
  });
}

function setDate(dateStr) {
  dateInput.value = dateStr;
  return load();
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

// ◀ ▶ は営業日単位で移動する（土日・祝日はカレンダー選択でのみ開ける）
document.getElementById("prev").addEventListener("click", async () => setDate((await nextWorkday(dateInput.value, -1)).date));
document.getElementById("next").addEventListener("click", async () => setDate((await nextWorkday(dateInput.value, 1)).date));
document.getElementById("today").addEventListener("click", () => setDate(new Date().toLocaleDateString("sv-SE")));
dateInput.addEventListener("change", load);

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

// ISO 文字列 / "HH:MM" をその日の経過分（ローカル時刻）に変換する
const isoToMinutes = (iso) => {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
};
const slotToMinutes = (slot) => {
  const [h, mi] = slot.split(":").map(Number);
  return h * 60 + mi;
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

setDate(new Date().toLocaleDateString("sv-SE")).then(focusFirstEmpty);
