import { today } from "./time.js";
import { setStatus, setWarning } from "./ui.js";
import { renderDayCalendar } from "./day-calendar.js";

// Claude 履歴の要約（/api/history）の読み込み・作り直し・描画。週の画面と入力ダイアログで共通に使う

export const fetchHistory = async (date) => (await fetch(`/api/history?date=${date}`)).json();

const toTime = (date) => date.toTimeString().slice(0, 5);

// date の要約をカレンダーに出す。その日の中にあれば、要約した時刻（緑）と現在時刻（赤）に線を引く。
// 過去の日付を後から要約したときは、その日の記録はそろっているので要約した時刻の線は出さない。
// plans（昨日たてた予定）を渡すと、予定のレーンにも出す。onCopy は renderDayCalendar と同じ
export function renderHistory(container, history, date, { plans, onCopy } = {}) {
  const lines = [];
  const summarizedAt = history.generatedAt && new Date(history.generatedAt);
  if (summarizedAt && summarizedAt.toLocaleDateString("sv-SE") === date) {
    lines.push({ time: toTime(summarizedAt), className: "summarized", title: `${toTime(summarizedAt)} に要約` });
  }
  const now = nowLine(date);
  // 現在時刻は、いまどの予定の時間かもわかるよう予定のレーンまで引く
  if (now) lines.push({ ...now, overPlans: true });
  renderDayCalendar(container, { events: history.events, plans, onCopy, lines });
}

// date が今日なら、現在時刻の線 { time, className, title } を返す。今日でなければ null
export function nowLine(date) {
  if (date !== today()) return null;
  const now = toTime(new Date());
  return { time: now, className: "now", title: `現在 ${now}` };
}

// 「要約する」ボタンを date に合わせて切り替える。未来の日はまだ履歴がないので押せなくする
export function updateSummarizeButton(button, date) {
  const future = date > today();
  button.disabled = future;
  button.title = future ? "未来の日は要約できません" : "";
}

// date の要約を作り直す。claude -p を待つので数十秒かかる。
// 結果はステータスに出し、できた要約を返す（失敗したら null）。待つ間は button を押せなくして二重に走らせず、aria-busy を付けて要約中のアニメーションを出す
export async function summarize(date, button) {
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  setStatus("要約中… 数十秒かかります");
  try {
    const res = await fetch(`/api/history?date=${date}`, { method: "POST" });
    const json = await res.json();
    if (!res.ok) {
      setStatus(json.error ?? "要約に失敗しました", true);
      return null;
    }
    if (json.warnings.length > 0) {
      setWarning(`要約しました。Claude Code の履歴の形式が変わったかもしれません: ${json.warnings.join(" / ")}`);
    } else {
      setStatus(`要約しました: ${json.events.length}件`);
    }
    return json;
  } catch {
    // サーバー停止などで fetch 自体が失敗した場合
    setStatus("要約に失敗しました", true);
    return null;
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}
