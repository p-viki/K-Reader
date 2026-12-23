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
  $("line").checked = !!res.lineMode;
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
$("input").onchange = (e) => e.target.files[0] && load(e.target.files[0]);
$("line").onchange = (e) => send({ type: "setLineMode", value: e.target.checked });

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
