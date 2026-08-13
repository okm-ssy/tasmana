const statusEl = document.getElementById("status");
const itemsEl = document.getElementById("items");
const countEl = document.getElementById("count");
const filtersEl = document.getElementById("filters");
const incidentItemsEl = document.getElementById("incident-items");
const incidentCountEl = document.getElementById("incident-count");

// ラベル3軸の選択肢マスタ。data/checklist-options.json の内容が API 経由で入る。
// 選択肢に依存する UI（絞り込みタブ・追加フォームのプルダウン）は読み込み後に組み立てる
const labelOptions = { phases: [], products: [], aspects: [] };

// 精査済みの観点（items）と、観点に落とし込む前の生の事象（incidents）。
// kind（"item" / "incident"）でどちらへの操作かを API に伝える
let items = [];
let incidents = [];

// 編集の自動保存で送るフィールド。事象はラベル3軸を持たない
const KIND_FIELDS = {
  item: ["text", "phases", "products", "aspects", "note"],
  incident: ["text", "note"],
};

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
}

const api = {
  list: async () => (await fetch("/api/checklist")).json(),
  add: (kind, fields) =>
    fetch(`/api/checklist?kind=${kind}`, { method: "POST", body: JSON.stringify(fields) }),
  update: (kind, id, fields) =>
    fetch(`/api/checklist?kind=${kind}&id=${id}`, { method: "PUT", body: JSON.stringify(fields) }),
  remove: (kind, id) => fetch(`/api/checklist?kind=${kind}&id=${id}`, { method: "DELETE" }),
};

// チェックボックス入りのプルダウン（複数選択。selectAll で「全選択」行を付ける）。
// el を DOM に挿し、現在の選択値は values() で取り出す。
// maxChars を指定すると選択値の表示を先頭 maxChars 文字＋…に省略する（未選択のラベルは省略しない）。
function createMultiSelect(label, options, initial, onChange, { selectAll = true, maxChars = 0, className = "" } = {}) {
  const el = document.createElement("details");
  el.className = "multi-select";
  if (className) el.classList.add(className);
  const summary = document.createElement("summary");
  const menu = document.createElement("div");
  menu.className = "menu";
  el.appendChild(summary);
  el.appendChild(menu);

  const addRow = (text) => {
    const row = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    const span = document.createElement("span");
    span.textContent = text;
    row.appendChild(box);
    row.appendChild(span);
    menu.appendChild(row);
    return box;
  };

  const allBox = selectAll ? addRow("全選択") : null;
  allBox?.parentElement.classList.add("all");

  const boxes = options.map((option) => {
    const box = addRow(option);
    box.value = option;
    box.checked = initial.includes(option);
    return box;
  });
  const values = () => boxes.filter((box) => box.checked).map((box) => box.value);
  const clear = () => {
    for (const box of boxes) box.checked = false;
    refreshSummary();
  };

  function refreshSummary() {
    const selected = values();
    let text =
      selected.length === 0 ? label
      : selected.length === options.length ? (maxChars ? "すべて" : `${label}: すべて`)
      : selected.join("、");
    if (maxChars && selected.length > 0 && text.length > maxChars) {
      text = `${text.slice(0, maxChars)}…`;
    }
    summary.textContent = text;
    summary.classList.toggle("placeholder", selected.length === 0);
    if (allBox) {
      allBox.checked = selected.length === options.length;
      allBox.indeterminate = selected.length > 0 && selected.length < options.length;
    }
  }

  allBox?.addEventListener("change", () => {
    for (const box of boxes) box.checked = allBox.checked;
    refreshSummary();
    onChange?.(values());
  });
  for (const box of boxes) {
    box.addEventListener("change", () => {
      refreshSummary();
      onChange?.(values());
    });
  }

  refreshSummary();
  return { el, values, clear };
}

// 開いているプルダウンの外側をクリックしたら閉じる
document.addEventListener("click", (e) => {
  for (const open of document.querySelectorAll(".multi-select[open]")) {
    if (!open.contains(e.target)) open.removeAttribute("open");
  }
});

// LLM に貼り付ける前提のテキスト形式。フェーズ/プロダクトは絞り込み用なので含めず、観点だけ書く。
// 事象（aspects なし）にもそのまま使う
function formatItem(item) {
  const aspects = item.aspects?.length ? `（観点: ${item.aspects.join("・")}）` : "";
  const lines = [`- ${item.text}${aspects}`];
  if (item.note) {
    lines.push(...`補足: ${item.note}`.split("\n").map((line) => `  ${line}`));
  }
  return lines.join("\n");
}

// 予実ページと同じ、ボタン内の一時表示（✓）でコピー完了を知らせる
function flash(button, label) {
  const original = button.textContent;
  button.textContent = label;
  setTimeout(() => (button.textContent = original), 1000);
}

async function copyToClipboard(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    flash(button, "✓");
  } catch {
    setStatus("コピーに失敗しました", true);
  }
}

// 編集の自動保存（項目ごとに500msデバウンス）
const saveTimers = new Map();
function scheduleSave(item, kind) {
  setStatus("編集中…");
  clearTimeout(saveTimers.get(item.id));
  saveTimers.set(item.id, setTimeout(async () => {
    saveTimers.delete(item.id);
    try {
      const fields = Object.fromEntries(KIND_FIELDS[kind].map((f) => [f, item[f]]));
      const res = await api.update(kind, item.id, fields);
      setStatus(res.ok ? "保存済み" : "保存に失敗しました", !res.ok);
    } catch {
      setStatus("保存に失敗しました", true);
    }
  }, 500));
}

// 入力要素を item のフィールドに双方向で結びつける
function bindField(el, item, field, kind) {
  el.value = item[field];
  el.addEventListener("input", () => {
    item[field] = el.value;
    scheduleSave(item, kind);
  });
}

// カード右上のアイコンボタン（⧉ / ✕）
function iconButton(className, text, title, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `icon-btn ${className}`;
  button.textContent = text;
  button.title = title;
  button.addEventListener("click", onClick);
  return button;
}

// 補足メモ欄。高さは内容に合わせて自動調整する（手動リサイズを不要にする）
function buildNote(item, kind, placeholder) {
  const note = document.createElement("textarea");
  note.className = "note";
  note.rows = 1;
  note.placeholder = placeholder;
  bindField(note, item, "note", kind);
  const fit = () => {
    note.style.height = "auto";
    note.style.height = `${note.scrollHeight + 2}px`; // +2 は上下ボーダー分
  };
  note.addEventListener("input", fit);
  requestAnimationFrame(fit); // scrollHeight は DOM 挿入後でないと取れない
  return note;
}

// 削除の確認と API 呼び出し。成功したら onRemoved で一覧から取り除いて再描画する
async function removeEntry(kind, item, onRemoved) {
  if (!confirm(`「${item.text}」を削除しますか？`)) return;
  try {
    const res = await api.remove(kind, item.id);
    if (!res.ok) throw new Error();
    onRemoved();
    setStatus("削除しました");
  } catch {
    setStatus("削除に失敗しました", true);
  }
}

function buildItem(item) {
  const card = document.createElement("article");
  card.className = "item";

  const head = document.createElement("div");
  head.className = "item-head";
  const text = document.createElement("input");
  text.type = "text";
  text.className = "text";
  bindField(text, item, "text", "item");
  head.appendChild(text);
  head.appendChild(iconButton("copy", "⧉", "この項目をコピー", (e) =>
    copyToClipboard(formatItem(item), e.currentTarget)));
  head.appendChild(iconButton("delete", "✕", "削除", () =>
    removeEntry("item", item, () => {
      items = items.filter((i) => i.id !== item.id);
      render();
    })));
  card.appendChild(head);

  card.appendChild(buildNote(item, "item", "補足・確認方法メモ"));

  // ラベルは フェーズ・プロダクト・観点 の順。フェーズ/プロダクトは4文字省略の小型表示
  const meta = document.createElement("div");
  meta.className = "item-meta";
  meta.appendChild(createMultiSelect("フェーズ", labelOptions.phases, item.phases, (values) => {
    item.phases = values;
    scheduleSave(item, "item");
  }, { maxChars: 4, className: "small" }).el);
  meta.appendChild(createMultiSelect("プロダクト", labelOptions.products, item.products, (values) => {
    item.products = values;
    scheduleSave(item, "item");
  }, { maxChars: 4, className: "small" }).el);
  meta.appendChild(createMultiSelect("観点", labelOptions.aspects, item.aspects, (values) => {
    item.aspects = values;
    scheduleSave(item, "item");
  }, { selectAll: false }).el);
  const created = document.createElement("span");
  created.className = "created";
  created.textContent = `追加: ${item.createdAt}`;
  meta.appendChild(created);
  card.appendChild(meta);

  return card;
}

// 事象カード。ラベル3軸は持たず、「観点へ」で追加フォームの下書きにできる
function buildIncident(item) {
  const card = document.createElement("article");
  card.className = "item";

  const head = document.createElement("div");
  head.className = "item-head";
  const text = document.createElement("input");
  text.type = "text";
  text.className = "text";
  bindField(text, item, "text", "incident");
  head.appendChild(text);

  const promote = document.createElement("button");
  promote.type = "button";
  promote.className = "promote";
  promote.textContent = "観点へ";
  promote.title = "内容とメモを観点の追加フォームに写す（事象は残る）";
  promote.addEventListener("click", () => promoteIncident(item));
  head.appendChild(promote);

  head.appendChild(iconButton("copy", "⧉", "この事象をコピー", (e) =>
    copyToClipboard(formatItem(item), e.currentTarget)));
  head.appendChild(iconButton("delete", "✕", "削除", () =>
    removeEntry("incident", item, () => {
      incidents = incidents.filter((i) => i.id !== item.id);
      renderIncidents();
    })));
  card.appendChild(head);

  card.appendChild(buildNote(item, "incident", "状況・原因メモ"));

  const meta = document.createElement("div");
  meta.className = "item-meta";
  const created = document.createElement("span");
  created.className = "created";
  created.textContent = `追加: ${item.createdAt}`;
  meta.appendChild(created);
  card.appendChild(meta);

  return card;
}

// 事象を下書きとして観点の追加フォームへ写す。
// 観点と事象は ID では紐付けない（観点化が済んだ事象は手動で削除する運用）
function promoteIncident(item) {
  switchLane("items");
  const textEl = document.getElementById("new-text");
  textEl.value = item.text;
  document.getElementById("new-note").value = item.note;
  textEl.focus();
}

// 絞り込みの選択状態（各軸とも "" = すべて）
const filters = { phases: "", products: "", aspects: "" };

// 絞り込み後の項目を表示順（新しい順）で返す。一覧表示と一括コピーで共用する
function visibleItems() {
  return items
    .filter((item) =>
      Object.entries(filters).every(
        ([key, value]) => !value || item[key].includes(value),
      ),
    )
    .reverse();
}

function render() {
  const visible = visibleItems();
  itemsEl.innerHTML = "";
  for (const item of visible) itemsEl.appendChild(buildItem(item));
  if (visible.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = items.length === 0
      ? "まだ項目がありません。考慮漏れの分析で見つかった観点を追加していきましょう。"
      : "絞り込みに一致する項目がありません。";
    itemsEl.appendChild(empty);
  }
  countEl.textContent = `${visible.length} / ${items.length} 件`;
}

// 事象一覧（新しい順）。絞り込みはない
function renderIncidents() {
  const list = [...incidents].reverse();
  incidentItemsEl.innerHTML = "";
  for (const item of list) incidentItemsEl.appendChild(buildIncident(item));
  if (list.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "まだ事象がありません。気になったことをその場で書き留めましょう。";
    incidentItemsEl.appendChild(empty);
  }
  incidentCountEl.textContent = `${incidents.length} 件`;
}

// 観点 / 事象メモ のレーン切り替え（データは両方読み込み済み）
function switchLane(lane) {
  for (const el of document.querySelectorAll(".lane")) {
    el.hidden = el.id !== `lane-${lane}`;
  }
  for (const tab of document.querySelectorAll(".lane-tab")) {
    tab.classList.toggle("active", tab.dataset.lane === lane);
  }
  // 非表示中に組み立てたカードはメモ欄の高さが測れていない（scrollHeight が 0）ため、表示してから作り直す
  if (lane === "incidents") renderIncidents();
  else render();
}

for (const tab of document.querySelectorAll(".lane-tab")) {
  tab.addEventListener("click", () => switchLane(tab.dataset.lane));
}

// 絞り込みは軸ごとのタブ（単一選択＋「すべて」）
function buildFilters() {
  filtersEl.innerHTML = "";
  for (const [key, label] of [["phases", "フェーズ"], ["products", "プロダクト"], ["aspects", "観点"]]) {
    const row = document.createElement("div");
    row.className = "filter-row";
    const rowLabel = document.createElement("span");
    rowLabel.className = "filter-label";
    rowLabel.textContent = label;
    row.appendChild(rowLabel);
    for (const value of ["", ...labelOptions[key]]) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "tab";
      tab.textContent = value || "すべて";
      tab.classList.toggle("active", filters[key] === value);
      tab.addEventListener("click", () => {
        filters[key] = value;
        for (const other of row.querySelectorAll(".tab")) other.classList.remove("active");
        tab.classList.add("active");
        render();
      });
      row.appendChild(tab);
    }
    filtersEl.appendChild(row);
  }
}

document.getElementById("copy-all").addEventListener("click", (e) => {
  const visible = visibleItems();
  if (visible.length === 0) {
    setStatus("コピーする項目がありません", true);
    return;
  }
  copyToClipboard(visible.map(formatItem).join("\n"), e.currentTarget);
});

// 追加フォームのラベル3軸
let newPhases, newProducts, newAspects;
function buildAddFormLabels() {
  newPhases = createMultiSelect("フェーズ", labelOptions.phases, [], null);
  newProducts = createMultiSelect("プロダクト", labelOptions.products, [], null);
  newAspects = createMultiSelect("観点", labelOptions.aspects, [], null, { selectAll: false });
  document.querySelector("#add-form .meta-row").prepend(newPhases.el, newProducts.el, newAspects.el);
}

document.getElementById("add-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const textEl = document.getElementById("new-text");
  const noteEl = document.getElementById("new-note");
  try {
    const res = await api.add("item", {
      text: textEl.value,
      note: noteEl.value,
      phases: newPhases.values(),
      products: newProducts.values(),
      aspects: newAspects.values(),
    });
    const json = await res.json();
    if (!res.ok) {
      setStatus(json.error ?? "追加に失敗しました", true);
      return;
    }
    items.push(json.item);
    textEl.value = "";
    noteEl.value = "";
    newPhases.clear();
    newProducts.clear();
    newAspects.clear();
    render();
    textEl.focus();
    setStatus("追加しました");
  } catch {
    setStatus("追加に失敗しました", true);
  }
});

document.getElementById("incident-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const textEl = document.getElementById("incident-text");
  const noteEl = document.getElementById("incident-note");
  try {
    const res = await api.add("incident", { text: textEl.value, note: noteEl.value });
    const json = await res.json();
    if (!res.ok) {
      setStatus(json.error ?? "追加に失敗しました", true);
      return;
    }
    incidents.push(json.item);
    textEl.value = "";
    noteEl.value = "";
    renderIncidents();
    textEl.focus();
    setStatus("追加しました");
  } catch {
    setStatus("追加に失敗しました", true);
  }
});

// 事象の一括コピー。溜まった事象を LLM に貼り付けて観点への抽象化に使う想定
document.getElementById("incident-copy-all").addEventListener("click", (e) => {
  if (incidents.length === 0) {
    setStatus("コピーする項目がありません", true);
    return;
  }
  copyToClipboard([...incidents].reverse().map(formatItem).join("\n"), e.currentTarget);
});

(async () => {
  try {
    const data = await api.list();
    items = data.items;
    incidents = data.incidents;
    Object.assign(labelOptions, data.options);
    buildFilters();
    buildAddFormLabels();
    render();
    renderIncidents();
  } catch {
    setStatus("読み込みに失敗しました", true);
  }
})();
