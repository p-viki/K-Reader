// 运行在页面 MAIN world：把电子书内容输出到控制台
(() => {
  const PAGE_SIZE = 900; // 每页字符数
  const LINE_SIZE = 100; // 逐行模式下每行最多字符数
  const SENTENCE_END = "。！？；!?;…」』\"'）)";
  let title = "";
  let pages = [];
  let currentPage = 0;
  let lines = [];
  let lineIndex = 0;
  let lineMode = true; // 默认逐行模式
  let chapterPages = [];
  let chapterLines = [];
  let linePages = []; // 每行对应的页码
  const BOOKMARK_PREFIX = "k-reader:bookmark:";
  let bookmarkKey = "";
  let bookmarkCache = {};

  const HIGHLIGHT = "background:#fff3b0;color:#555;font-weight:bold;padding:0 2px";
  const TITLE_STYLE = "font-size:20px;font-weight:bold;color:#888;padding:8px 0";
  const MUTED = "color:#888;font-size:12px";
  const TEXT = "color:#999";

  // 统一以灰色输出文字（% 转义，避免被 console 当作格式符）
  function log(text, style = TEXT) {
    console.log("%c" + String(text).replace(/%/g, "%%"), style);
  }

  const paragraphs = (text) => text.split(/\n+/).map(s => s.trim()).filter(Boolean);

  // 长段落再切成不超过 LINE_SIZE 的小行，优先在句末标点处断开
  function splitParagraph(paragraph) {
    const pieces = [];
    let start = 0;
    while (paragraph.length - start > LINE_SIZE) {
      let cut = start + LINE_SIZE;
      const floor = start + Math.floor(LINE_SIZE / 2);
      for (let i = cut - 1; i > floor; i--) {
        if (SENTENCE_END.includes(paragraph[i])) {
          cut = i + 1;
          break;
        }
      }
      pieces.push({ text: paragraph.slice(start, cut), offset: start });
      start = cut;
    }
    if (start < paragraph.length) pieces.push({ text: paragraph.slice(start), offset: start });
    return pieces;
  }

  function paginate(text) {
    const list = [];
    const chunkPages = []; // 每段各分片（每 900 字）对应的本章页码
    let current = "";

    paragraphs(text).forEach((paragraph, index) => {
      const chunks = (chunkPages[index] = []);
      // 超长段落拆分
      for (let i = 0; i < paragraph.length; i += PAGE_SIZE) {
        const chunk = paragraph.slice(i, i + PAGE_SIZE);
        if (current && current.length + chunk.length > PAGE_SIZE) {
          list.push(current);
          current = "";
        }
        chunks.push({ offset: i, page: list.length });
        current += (current ? "\n\n" : "") + chunk;
      }
    });

    if (current) list.push(current);
    return { list, chunkPages };
  }

  // 按章节切页、切行，并记录每章的起止位置和每行所在页码
  function build(bookTitle, text, chapters) {
    const list = chapters?.length ? chapters : [{ title: bookTitle, text }];
    pages = [];
    lines = [];
    linePages = [];
    chapterPages = [];
    chapterLines = [];

    for (const chapter of list) {
      const chapterText = chapter.text || "";
      const chapterParagraphs = paragraphs(chapterText);

      const pageFrom = pages.length;
      const { list: chapterPageList, chunkPages } = paginate(chapterText);
      pages.push(...chapterPageList);
      if (pages.length > pageFrom) {
        chapterPages.push({ title: chapter.title || "", start: pageFrom, end: pages.length });
      }

      const lineFrom = lines.length;
      chapterParagraphs.forEach((paragraph, p) => {
        const chunks = chunkPages[p] || [{ offset: 0, page: 0 }];
        for (const piece of splitParagraph(paragraph)) {
          let pageIdx = chunks[0].page;
          for (const chunk of chunks) if (chunk.offset <= piece.offset) pageIdx = chunk.page;
          lines.push(piece.text);
          linePages.push(pageFrom + pageIdx);
        }
      });
      if (lines.length > lineFrom) {
        chapterLines.push({ title: chapter.title || "", start: lineFrom, end: lines.length });
      }
    }
  }

  function locate() {
    const ranges = lineMode ? chapterLines : chapterPages;
    const pos = lineMode ? lineIndex : currentPage;
    const i = ranges.findIndex((r) => pos >= r.start && pos < r.end);
    return { ranges, i, range: i >= 0 ? ranges[i] : null };
  }

  function status() {
    const { i, range, ranges } = locate();
    const base = lineMode
      ? { title, page: lineIndex + 1, total: lines.length, lineMode }
      : { title, page: currentPage + 1, total: pages.length, lineMode };
    return { ...base, chapter: i + 1, chapters: ranges.length, chapterTitle: range?.title || "" };
  }

  function bookmarkState() {
    return { lineMode, page: currentPage, line: lineIndex };
  }

  function saveProgress() {
    if (!bookmarkKey) return;
    window.postMessage({ source: "k-reader-store", action: "set", key: bookmarkKey, value: bookmarkState() }, "*");
  }

  function applyState(record) {
    if (!record) return false;
    lineMode = Boolean(record.lineMode);
    const page = Number(record.page);
    const line = Number(record.line);
    if (Number.isInteger(page) && page >= 0 && page < pages.length) currentPage = page;
    if (Number.isInteger(line) && line >= 0 && line < lines.length) lineIndex = line;
    return true;
  }

  // 其他标签页改了进度：同步到当前标签页（同一本书才跟随）
  function syncBookmark(key, value) {
    if (value) bookmarkCache[key] = value;
    if (!bookmarkKey || key !== bookmarkKey || !value) return;
    const same = Boolean(value.lineMode) === lineMode &&
      Number(value.page) === currentPage && Number(value.line) === lineIndex;
    if (same) return;
    if (applyState(value)) lineMode ? renderLines() : render();
  }

  // 折叠整页；传入当前行号时在折叠块内高亮对应行
  function pageGroup(pageIndex, currentLineIndex) {
    console.groupCollapsed(`📖 第 ${pageIndex + 1} / ${pages.length} 页 · 点击展开阅读`);
    if (currentLineIndex === undefined) {
      for (const pageLine of pages[pageIndex].split("\n").filter((l) => l.trim())) log(pageLine);
    } else {
      for (let k = 0; k < lines.length; k++) {
        if (linePages[k] !== pageIndex) continue;
        if (k === currentLineIndex) log(lines[k], HIGHLIGHT);
        else log(lines[k]);
      }
    }
    console.groupEnd();
  }

  function render() {
    if (!pages.length) {
      log("阅读器未加载书籍，请使用 reader.load('书名', '书籍正文')");
      return;
    }

    const { i, range, ranges } = locate();
    console.clear();

    log(title, TITLE_STYLE);
    log(`第 ${i + 1} / ${ranges.length} 章 · ${range.title}`, MUTED);
    pageGroup(currentPage);
    log(`${currentPage + 1} / ${pages.length}`, MUTED);
    log("快捷键：Alt + A 下一页 | Alt + Q 上一页 | Alt + S 下一章 | Alt + W 上一章 | 清屏：popup 按钮或 reader.clear()", MUTED);
    log("命令：reader.next() / reader.prev() / reader.go(页码)", MUTED);
  }

  // 逐行模式：保留折叠整页（折叠块内高亮当前行），逐行输出已读内容
  function renderLines() {
    if (!lines.length) {
      log("阅读器未加载书籍，请使用 reader.load('书名', '书籍正文')");
      return;
    }

    const { i, range, ranges } = locate();
    const pageIndex = linePages[lineIndex] ?? 0;
    console.clear();

    log(title, TITLE_STYLE);
    log(`第 ${i + 1} / ${ranges.length} 章 · ${range.title}`, MUTED);
    log("Alt + A 下一行 | Alt + Q 上一行 | Alt + S 下一章 | Alt + W 上一章 | 清屏：popup 按钮或 reader.clear()", MUTED);

    pageGroup(pageIndex, lineIndex);

    for (let k = range.start; k <= lineIndex; k++) log(lines[k]);

    log(`${lineIndex + 1} / ${lines.length}`, MUTED);
  }

  function load(bookTitle, text, chapters) {
    title = bookTitle;
    bookmarkKey = BOOKMARK_PREFIX + bookTitle;
    build(bookTitle, text, chapters);
    currentPage = 0;
    lineIndex = 0;
    applyState(bookmarkCache[bookmarkKey]);
    lineMode ? renderLines() : render();
    return status();
  }

  function next() {
    if (lineMode) {
      if (lineIndex < lines.length - 1) {
        const pageBefore = linePages[lineIndex] ?? 0;
        lineIndex++;
        // 跨页时清屏重绘，让折叠区显示当前页；同页内追加输出避免闪烁
        if ((linePages[lineIndex] ?? 0) !== pageBefore) renderLines();
        else log(lines[lineIndex]);
        saveProgress();
      }
      return status();
    }

    if (currentPage < pages.length - 1) {
      currentPage++;
      render();
      saveProgress();
    }
    return status();
  }

  function prev() {
    if (lineMode) {
      if (lineIndex > 0) {
        lineIndex--;
        renderLines();
        saveProgress();
      }
      return status();
    }

    if (currentPage > 0) {
      currentPage--;
      render();
      saveProgress();
    }
    return status();
  }

  function go(value) {
    const index = Number(value) - 1;
    if (!Number.isInteger(index)) return status();

    if (lineMode) {
      if (index >= 0 && index < lines.length) {
        lineIndex = index;
        renderLines();
        saveProgress();
      }
      return status();
    }

    if (index >= 0 && index < pages.length) {
      currentPage = index;
      render();
      saveProgress();
    }
    return status();
  }

  // 下一章：跳到下一章开头，逐行模式追加新章开头，不清屏
  function nextChapter() {
    const { i, ranges } = locate();
    if (i < 0 || i >= ranges.length - 1) return status();

    const next = ranges[i + 1];
    if (lineMode) {
      lineIndex = next.start;
      const pageIndex = linePages[lineIndex] ?? 0;
      log(`── 第 ${i + 2} / ${ranges.length} 章 · ${next.title} ──`, MUTED);
      pageGroup(pageIndex, lineIndex);
      log(lines[lineIndex]);
    } else {
      currentPage = next.start;
      render();
    }
    saveProgress();
    return status();
  }

  // 清屏：清除前面显示的文字，逐行模式下保留当前行
  function clearConsole() {
    console.clear();
    if (lineMode && lines.length) log(lines[lineIndex]);
    return status();
  }

  function prevChapter() {
    const { i, ranges } = locate();
    if (i <= 0) return status();

    const start = ranges[i - 1].start;
    if (lineMode) {
      lineIndex = start;
      renderLines();
    } else {
      currentPage = start;
      render();
    }
    saveProgress();
    return status();
  }

  function setLineMode(on) {
    const target = Boolean(on);
    if (target !== lineMode) {
      if (target) {
        // 页 → 行：定位到当前页对应的小行
        const k = linePages.findIndex((p) => p >= currentPage);
        lineIndex = k >= 0 ? k : Math.max(0, lines.length - 1);
      } else {
        // 行 → 页：定位到当前行所在的页
        currentPage = linePages[lineIndex] ?? 0;
      }
    }
    lineMode = target;
    lineMode ? renderLines() : render();
    saveProgress();
    return status();
  }

  window.reader = { load, next, prev, go, nextChapter, prevChapter, clear: clearConsole, setLineMode, status };

  // 快捷键由扩展命令转发（background.js → bridge.js → 这里），页面或控制台聚焦都能触发

  // 接收 popup 桥接脚本发来的指令
  window.addEventListener("message", (e) => {
    if (e.data?.source !== "k-reader-bridge") return;

    const { id, type, page, value } = e.data;
    const result = type === "load"
      ? load(e.data.title, e.data.text, e.data.chapters)
      : window.reader[type]?.(page ?? value);
    window.postMessage({ source: "k-reader", id, result: result ?? status() }, "*");
  });

  // 跨标签页 / 跨重启的阅读进度（由 bridge.js 读写 chrome.storage.local）
  window.addEventListener("message", (e) => {
    if (e.data?.source === "k-reader-bookmarks") {
      Object.assign(bookmarkCache, e.data.bookmarks || {});
      if (bookmarkKey && bookmarkCache[bookmarkKey]) syncBookmark(bookmarkKey, bookmarkCache[bookmarkKey]);
    } else if (e.data?.source === "k-reader-bookmark") {
      syncBookmark(e.data.key, e.data.value);
    }
  });

  log("阅读器已初始化！", MUTED);
  log("使用 reader.load('书名', '书籍正文') 加载书籍。", MUTED);
})();
