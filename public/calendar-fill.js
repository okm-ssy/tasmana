import { CORE_END } from "./time.js";
import { setStatus } from "./ui.js";
import { fillEmptySlots } from "./slots.js";

// Google カレンダーの予定（/api/calendar）を、30分枠の列の空き枠に流し込む。予実ページと週の画面で共通に使う

// ISO 文字列をその日の経過分（ローカル時刻）に変換する
const isoToMinutes = (iso) => {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
};

// カレンダー上の予定名がこの表に完全一致したら、枠には短い名前のほうを入れる
const EVENT_RENAMES = {
  "5分朝会☀": "朝会",
};

// 取得した予定を指定列の空き枠に流し込む（入力済みの枠は上書きしない）
function applyEvents(section, events) {
  const timed = events
    .filter((ev) => !ev.allDay) // 終日予定は時間枠に対応しないためスキップ
    .map((ev) => ({
      label: EVENT_RENAMES[ev.summary] ?? ev.summary,
      start: isoToMinutes(ev.start),
      end: isoToMinutes(ev.end),
    }))
    // コア時間終了（19:00）以降に始まる予定は個人的なものなので反映しない。
    // 19:00 をまたぐ仕事の予定（18:30 開始など）は残す。
    .filter((ev) => ev.start < CORE_END)
    .sort((a, b) => a.start - b.start);
  return fillEmptySlots(section, timed);
}

// sections の各列（section.dataset.date の日）に、その日の予定を流し込む。
// 1枠でも埋めたら onFilled を呼ぶ（呼び出し側で保存するため）。結果はステータスに出す
export async function fillFromCalendar(sections, onFilled) {
  setStatus("カレンダー取得中…");
  try {
    const results = await Promise.all(
      sections.map(async (section) => {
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
    if (filled > 0) onFilled();
    setStatus(`カレンダー取得: ${filled}枠を埋めました`);
  } catch {
    setStatus("カレンダー取得に失敗しました", true);
  }
}
