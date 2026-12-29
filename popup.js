const $ = (id) => document.getElementById(id);
let tab;

function show(text) {
  $("status").textContent = text;
}

async function send(msg) {
  let res;
  try {
    res = await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    return show("当前页面未注入脚本，请刷新页面或换普通网页");
  }
  const chapter = res.chapters > 1 && res.chapterTitle ? ` · ${res.chapterTitle}` : "";
  show(res.total ? `${res.title}${chapter} · 第 ${res.page} / ${res.total} ${res.lineMode ? "行" : "页"}` : "未加载书籍");
  const display = res.display || "element";
  $("display").value = display;
  $("lineRow").hidden = display !== "console";
  $("elementSettings").hidden = display !== "element";
  $("floatSettings").hidden = display !== "float";
  $("line").checked = !!res.lineMode;
  $("pick").hidden = display !== "element";
  if (res.fontSize) $("fontSize").value = res.fontSize;
  if (res.color) $("color").value = res.color;
  if (res.lines) $("lines").value = res.lines;
  if (res.chars) $("chars").value = res.chars;
}

async function load(file) {
  let book;
  try {
    book = await readBook(file);
  } catch (err) {
    return show(`${file.name}：${err.message}`);
  }
  send({ type: "load", ...book });
}

// 扩展包内 books/ 目录的书不需要授权即可读取
async function listBooks() {
  const root = await chrome.runtime.getPackageDirectoryEntry();
  const dir = await new Promise((resolve, reject) => root.getDirectory("books", {}, resolve, reject));

  const entries = [];
  const reader = dir.createReader();
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    entries.push(...batch);
  }
  return entries.filter((entry) => entry.isFile && /\.(epub|txt)$/i.test(entry.name));
}

async function renderBooks() {
  let books;
  try {
    books = await listBooks();
  } catch {
    return show("未找到 books 目录");
  }

  // EPUB 优先，其次按名称排序
  books.sort((a, b) =>
    (/\.epub$/i.test(b.name) - /\.epub$/i.test(a.name)) || a.name.localeCompare(b.name, "zh")
  );

  $("list").replaceChildren(...books.map((entry) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.textContent = entry.name;
    button.onclick = () => entry.file(load);
    li.append(button);
    return li;
  }));

  if (!books.length) show("books 目录里没有 .epub / .txt 文件");
}

$("prev").onclick = () => send({ type: "prev" });
$("next").onclick = () => send({ type: "next" });
$("go").onclick = () => send({ type: "go", page: Number($("page").value) });
$("file").onclick = () => $("input").click();
$("clear").onclick = () => send({ type: "clear" });
$("guide").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("guide.html") });
$("input").onchange = (e) => e.target.files[0] && load(e.target.files[0]);
$("line").onchange = (e) => send({ type: "setLineMode", value: e.target.checked });
$("display").onchange = (e) => send({ type: "setDisplay", value: e.target.value });
$("pick").onclick = () => send({ type: "pickElement" });

const PREFS_KEY = "k-reader:prefs";

function savePrefs() {
  const fontSize = Math.min(72, Math.max(10, Number($("fontSize").value) || 18));
  const lines = Math.min(10, Math.max(1, Number($("lines").value) || 2));
  const chars = Math.min(2000, Math.max(1, Number($("chars").value) || 100));
  const color = $("color").value || "#ffffff";
  chrome.storage.local.get(PREFS_KEY).then((all) => {
    chrome.storage.local.set({ [PREFS_KEY]: { ...(all[PREFS_KEY] || {}), fontSize, lines, chars, color } });
  });
}

$("fontSize").onchange = savePrefs;
$("color").onchange = savePrefs;
$("lines").onchange = savePrefs;
$("chars").onchange = savePrefs;

chrome.storage.local.get(PREFS_KEY).then((all) => {
  const prefs = all[PREFS_KEY];
  if (!prefs) return;
  if (prefs.fontSize) $("fontSize").value = prefs.fontSize;
  if (prefs.color) $("color").value = prefs.color;
  if (prefs.lines) $("lines").value = prefs.lines;
  if (prefs.chars) $("chars").value = prefs.chars;
});

const theme = $("theme");
theme.value = localStorage.getItem("k-reader-theme") || "auto";
theme.onchange = () => {
  document.documentElement.dataset.theme = theme.value;
  localStorage.setItem("k-reader-theme", theme.value);
};

chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => {
  tab = t;
  send({ type: "status" });
});

renderBooks();
