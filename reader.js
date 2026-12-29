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
  let displayMode = "element"; // console | float | element，默认网页元素
  const prefs = { fontSize: 18, color: "#ffffff", lines: 2, width: 420, height: 0, chars: 100 };
  let overlayHost = null;
  let overlayHidden = false;
  // 悬浮模式按显示宽度把正文切成「视觉行」，默认每屏输出 prefs.lines 行
  let floatRows = [];
  let rowLine = [];
  let rowOffset = [];
  let floatChapters = [];
  let floatRowIndex = 0;
  let floatOffset = 0;
  let measureCtx = null;
  let rowsLayoutKey = "";
  // 网页元素模式：把正文写入页面上选中的元素，只改文本
  let elementTarget = null;
  let elementBackup = null;
  let elementSelector = "";
  let picking = false;
  let pickerHost = null;
  let pickHover = null;
  let pickSavedStyle = null;
  const isRowMode = () => displayMode === "float" || displayMode === "element";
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
    floatChapters = [];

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
      const offsets = [];
      let clean = 0;
      chapterParagraphs.forEach((paragraph, p) => {
        const chunks = chunkPages[p] || [{ offset: 0, page: 0 }];
        for (const piece of splitParagraph(paragraph)) {
          let pageIdx = chunks[0].page;
          for (const chunk of chunks) if (chunk.offset <= piece.offset) pageIdx = chunk.page;
          lines.push(piece.text);
          linePages.push(pageFrom + pageIdx);
          offsets.push(clean + piece.offset);
        }
        clean += paragraph.length;
      });
      if (lines.length > lineFrom) {
        chapterLines.push({ title: chapter.title || "", start: lineFrom, end: lines.length });
        floatChapters.push({ lineStart: lineFrom, offsets, text: chapterText });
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
    if (isRowMode() && lines.length) ensureRows();
    const { i, range, ranges } = locate();
    const base = isRowMode()
      ? { title, page: floatRowIndex + 1, total: floatRows.length, lineMode }
      : lineMode
        ? { title, page: lineIndex + 1, total: lines.length, lineMode }
        : { title, page: currentPage + 1, total: pages.length, lineMode };
    return { ...base, chapter: i + 1, chapters: ranges.length, chapterTitle: range?.title || "", display: displayMode, fontSize: prefs.fontSize, color: prefs.color, lines: prefs.lines, chars: prefs.chars };
  }

  function bookmarkState() {
    return { lineMode, page: currentPage, line: lineIndex, display: displayMode, floatOffset, selector: elementSelector || "" };
  }

  function saveProgress() {
    if (!bookmarkKey) return;
    window.postMessage({ source: "k-reader-store", action: "set", key: bookmarkKey, value: bookmarkState() }, "*");
  }

  function applyState(record) {
    if (!record) return false;
    lineMode = Boolean(record.lineMode);
    if (record.display === "float" || record.display === "console" || record.display === "element") displayMode = record.display;
    if (displayMode !== "console") lineMode = true;
    const page = Number(record.page);
    const line = Number(record.line);
    const offset = Number(record.floatOffset);
    if (Number.isInteger(page) && page >= 0 && page < pages.length) currentPage = page;
    if (Number.isInteger(line) && line >= 0 && line < lines.length) lineIndex = line;
    floatOffset = Number.isInteger(offset) && offset >= 0 ? offset : 0;
    if (typeof record.selector === "string") elementSelector = record.selector;
    return true;
  }

  // 其他标签页改了进度：同步到当前标签页（同一本书才跟随）
  function syncBookmark(key, value) {
    if (value) bookmarkCache[key] = value;
    if (!bookmarkKey || key !== bookmarkKey || !value) return;
    const same = Boolean(value.lineMode) === lineMode &&
      Number(value.page) === currentPage && Number(value.line) === lineIndex &&
      Number(value.floatOffset || 0) === floatOffset &&
      (value.display || displayMode) === displayMode;
    if (same) return;
    if (applyState(value)) {
      if (isRowMode()) {
        positionFloat();
        if (displayMode === "element" && !elementTarget) resolveElement();
      }
      lineMode ? renderLines() : render();
    }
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

  const FLOAT_WIDTH = 420; // 悬浮窗默认宽度

  const OVERLAY_CSS = `
    :host { all: initial; }
    .lyrics { position: fixed; top: 100px; right: 24px;
      overflow: hidden; padding: 4px 8px; box-sizing: border-box;
      display: flex; flex-direction: column; gap: 2px;
      color: #ffffff; font-size: 18px; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif;
      line-height: 1.6; text-align: center;
      text-shadow: 0 1px 2px rgba(0,0,0,.85), 0 0 6px rgba(0,0,0,.5);
      cursor: grab; user-select: none; background: transparent; border: none; box-shadow: none; }
    .line { white-space: nowrap; }
    .line.current { font-weight: 700; }
  `;

  function getMeasureCtx() {
    if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
    return measureCtx;
  }

  function rowsStep() {
    return Math.min(10, Math.max(1, Math.round(prefs.lines) || 2));
  }

  function layoutKey() {
    return `${title}:${displayMode}:${prefs.fontSize}:${prefs.width}:${prefs.chars}:${lines.length}`;
  }

  function ensureRows() {
    if (layoutKey() !== rowsLayoutKey || !floatRows.length) buildFloatRows();
  }

  // 按当前显示方式把正文连续切片：悬浮窗按宽度切视觉行，网页元素按字数切块
  function buildFloatRows() {
    floatRows = [];
    rowLine = [];
    rowOffset = [];
    rowsLayoutKey = layoutKey();
    if (!lines.length || !floatChapters.length) return;
    const elementMode = displayMode === "element";
    let ctx = null;
    let limit;
    if (elementMode) {
      limit = Math.min(2000, Math.max(1, Math.round(prefs.chars) || 100));
    } else {
      ctx = getMeasureCtx();
      ctx.font = `${prefs.fontSize}px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif`;
      limit = Math.max(40, (prefs.width || FLOAT_WIDTH) - 16);
    }
    const widthOf = (ch) => elementMode ? ch.length : ctx.measureText(ch).width;
    const sep = elementMode ? "\n" : "\u3000";

    for (const chapter of floatChapters) {
      const paragraphsText = paragraphs(chapter.text);
      let row = "";
      let rowWidth = 0;
      let rowStartClean = 0;
      let clean = 0;
      let linePtr = 0;

      const anchor = (cleanAtRow) => {
        while (linePtr + 1 < chapter.offsets.length && chapter.offsets[linePtr + 1] <= cleanAtRow) linePtr++;
        return {
          line: chapter.lineStart + linePtr,
          offset: Math.max(0, cleanAtRow - chapter.offsets[linePtr])
        };
      };
      const flush = () => {
        if (!row) return;
        const pos = anchor(rowStartClean);
        floatRows.push(row);
        rowLine.push(pos.line);
        rowOffset.push(pos.offset);
        row = "";
        rowWidth = 0;
      };

      for (let p = 0; p < paragraphsText.length; p++) {
        if (p > 0) {
          const sepWidth = widthOf(sep);
          if (row && rowWidth + sepWidth > limit) flush();
          if (!row) rowStartClean = clean;
          row += sep;
          rowWidth += sepWidth;
        }
        for (const ch of paragraphsText[p]) {
          const w = widthOf(ch);
          if (row && rowWidth + w > limit) flush();
          if (!row) rowStartClean = clean;
          row += ch;
          rowWidth += w;
          clean++;
        }
      }
      flush();
    }
  }

  function findFloatRow(li, offset) {
    let idx = 0;
    for (let r = 0; r < floatRows.length; r++) {
      if (rowLine[r] < li || (rowLine[r] === li && rowOffset[r] <= offset)) idx = r;
      else break;
    }
    return idx;
  }

  function syncFloatPosition() {
    if (!floatRows.length) {
      floatRowIndex = 0;
      floatOffset = 0;
      return;
    }
    floatRowIndex = Math.max(0, Math.min(floatRowIndex, floatRows.length - 1));
    lineIndex = rowLine[floatRowIndex];
    floatOffset = rowOffset[floatRowIndex];
  }

  function positionFloat() {
    ensureRows();
    floatRowIndex = findFloatRow(lineIndex, floatOffset);
    syncFloatPosition();
  }

  function savePrefs() {
    window.postMessage({
      source: "k-reader-store",
      action: "set",
      key: "k-reader:prefs",
      value: {
        fontSize: prefs.fontSize,
        color: prefs.color,
        lines: prefs.lines,
        width: prefs.width,
        height: prefs.height,
        chars: prefs.chars
      }
    }, "*");
  }

  function applyPrefs(value) {
    if (!value) return;
    const prevSize = prefs.fontSize;
    const prevLines = prefs.lines;
    const size = Number(value.fontSize);
    if (Number.isFinite(size)) prefs.fontSize = Math.min(72, Math.max(10, Math.round(size)));
    const rows = Number(value.lines);
    if (Number.isFinite(rows)) prefs.lines = Math.min(10, Math.max(1, Math.round(rows)));
    const width = Number(value.width);
    if (Number.isFinite(width)) prefs.width = Math.min(4000, Math.max(180, Math.round(width)));
    const height = Number(value.height);
    if (Number.isFinite(height)) prefs.height = Math.min(4000, Math.max(0, Math.round(height)));
    const chars = Number(value.chars);
    if (Number.isFinite(chars)) prefs.chars = Math.min(2000, Math.max(1, Math.round(chars)));
    if (typeof value.color === "string") prefs.color = value.color;
    let resetHeight = false;
    if (prefs.height > 0 && (prefs.fontSize !== prevSize || prefs.lines !== prevLines)) {
      prefs.height = 0;
      resetHeight = true;
    }
    if (isRowMode()) {
      positionFloat();
      if (displayMode === "float") renderOverlay();
      else renderElement();
    }
    if (resetHeight) savePrefs();
  }

  function ensureOverlay() {
    if (overlayHost && overlayHost.isConnected) return overlayHost.shadowRoot;
    overlayHost = document.createElement("div");
    overlayHost.id = "k-reader-overlay";
    overlayHost.style.display = overlayHidden ? "none" : "";
    (document.body || document.documentElement).appendChild(overlayHost);
    const root = overlayHost.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(OVERLAY_CSS);
    root.adoptedStyleSheets = [sheet];
    root.innerHTML = `<div class="lyrics"></div>`;
    const box = root.querySelector(".lyrics");
    box.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const rect = box.getBoundingClientRect();
      const move = (ev) => {
        box.style.left = rect.left + ev.clientX - e.clientX + "px";
        box.style.top = rect.top + ev.clientY - e.clientY + "px";
        box.style.right = "auto";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
    // 滚轮 / 触控板捏合放大缩小悬浮窗宽高（不改字号）
    box.addEventListener("wheel", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.deltaY) return;
      const rect = box.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      const baseWidth = prefs.width || rect.width;
      const baseHeight = prefs.height || rect.height;
      const maxWidth = Math.max(180, Math.round(window.innerWidth - 16));
      const maxHeight = Math.max(40, Math.round(window.innerHeight - 80));
      const width = Math.min(maxWidth, Math.max(180, Math.round(baseWidth * factor)));
      const height = Math.min(maxHeight, Math.max(40, Math.round(baseHeight * factor)));
      const widthChanged = width !== prefs.width;
      prefs.width = width;
      prefs.height = height;
      if (widthChanged) positionFloat();
      renderOverlay();
      savePrefs();
    }, { passive: false });
    return root;
  }

  function renderOverlay() {
    if (!pages.length || !lines.length) return;
    ensureRows();
    const root = ensureOverlay();
    const box = root.querySelector(".lyrics");
    box.style.width = prefs.width + "px";
    box.style.height = prefs.height ? prefs.height + "px" : "auto";
    box.style.color = prefs.color;
    box.style.fontSize = prefs.fontSize + "px";
    const step = rowsStep();
    const frag = document.createDocumentFragment();
    for (let k = 0; k < step && floatRowIndex + k < floatRows.length; k++) {
      const div = document.createElement("div");
      div.className = k === 0 ? "line current" : "line";
      div.textContent = floatRows[floatRowIndex + k];
      frag.append(div);
    }
    box.replaceChildren(frag);
  }

  function removeOverlay() {
    if (overlayHost) overlayHost.remove();
    overlayHost = null;
  }

  function cssSelector(el) {
    if (el.id) return "#" + CSS.escape(el.id);
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (node.id) {
        parts.unshift("#" + CSS.escape(node.id));
        break;
      }
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const siblings = [...parent.children].filter((c) => c.tagName === node.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(" > ");
  }

  function restoreElement() {
    if (elementTarget && elementBackup) elementTarget.replaceChildren(...elementBackup);
    elementTarget = null;
    elementBackup = null;
  }

  function setElementTarget(el) {
    restoreElement();
    elementTarget = el;
    elementSelector = cssSelector(el);
    elementBackup = [...el.childNodes].map((n) => n.cloneNode(true));
  }

  function resolveElement() {
    if (elementTarget && elementTarget.isConnected) return true;
    elementTarget = null;
    elementBackup = null;
    if (!elementSelector) return false;
    const el = document.querySelector(elementSelector);
    if (!el) return false;
    setElementTarget(el);
    return true;
  }

  function renderElement() {
    if (!elementTarget || !pages.length || !lines.length) return;
    ensureRows();
    elementTarget.textContent = floatRows[floatRowIndex] ?? "";
  }

  function restoreHover() {
    if (pickHover && pickSavedStyle) {
      pickHover.style.outline = pickSavedStyle.outline;
      pickHover.style.outlineOffset = pickSavedStyle.offset;
    }
    pickHover = null;
    pickSavedStyle = null;
  }

  function onPickMove(e) {
    const el = e.target;
    if (!el || el.nodeType !== 1 || el.closest("#k-reader-picker, #k-reader-overlay")) return;
    if (pickHover === el) return;
    restoreHover();
    pickHover = el;
    pickSavedStyle = { outline: el.style.outline, offset: el.style.outlineOffset };
    el.style.outline = "2px solid #4f7cff";
    el.style.outlineOffset = "2px";
  }

  function onPickClick(e) {
    const el = e.target;
    if (!el || el.nodeType !== 1 || el.closest("#k-reader-picker, #k-reader-overlay")) return;
    e.preventDefault();
    e.stopPropagation();
    stopPicker();
    setElementTarget(el);
    positionFloat();
    renderElement();
    saveProgress();
  }

  function onPickKey(e) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    stopPicker();
    if (displayMode === "element" && !elementTarget) setDisplay("console");
  }

  function stopPicker() {
    if (!picking) return;
    picking = false;
    window.removeEventListener("mousemove", onPickMove, true);
    window.removeEventListener("click", onPickClick, true);
    window.removeEventListener("keydown", onPickKey, true);
    restoreHover();
    if (pickerHost) pickerHost.remove();
    pickerHost = null;
  }

  function startPicker() {
    if (picking) return;
    picking = true;
    pickerHost = document.createElement("div");
    pickerHost.id = "k-reader-picker";
    const root = pickerHost.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`.tip { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); padding: 8px 14px; border-radius: 8px; background: rgba(30,30,30,.92); color: #fff; font: 14px/1.5 "Microsoft YaHei", sans-serif; pointer-events: none; z-index: 2147483647; white-space: nowrap; }`);
    root.adoptedStyleSheets = [sheet];
    root.innerHTML = `<div class="tip">点击页面元素作为阅读输出区域，Esc 取消</div>`;
    (document.body || document.documentElement).appendChild(pickerHost);
    window.addEventListener("mousemove", onPickMove, true);
    window.addEventListener("click", onPickClick, true);
    window.addEventListener("keydown", onPickKey, true);
  }

  function render(clear = true) {
    if (displayMode === "float") return renderOverlay();
    if (displayMode === "element") return renderElement();
    if (overlayHost) removeOverlay();
    if (!pages.length) {
      log("阅读器未加载书籍，请使用 reader.load('书名', '书籍正文')");
      return;
    }

    const { i, range, ranges } = locate();
    if (clear) console.clear();

    log(title, TITLE_STYLE);
    log(`第 ${i + 1} / ${ranges.length} 章 · ${range.title}`, MUTED);
    pageGroup(currentPage);
    log(`${currentPage + 1} / ${pages.length}`, MUTED);
    log("快捷键：Alt + A 下一页 | Alt + Q 上一页 | Alt + S 下一章 | Alt + W 上一章 | 清屏：popup 按钮或 reader.clear()", MUTED);
    log("命令：reader.next() / reader.prev() / reader.go(页码)", MUTED);
  }

  // 逐行模式：保留折叠整页（折叠块内高亮当前行），逐行输出已读内容
  function renderLines(clear = true) {
    if (displayMode === "float") return renderOverlay();
    if (displayMode === "element") return renderElement();
    if (overlayHost) removeOverlay();
    if (!lines.length) {
      log("阅读器未加载书籍，请使用 reader.load('书名', '书籍正文')");
      return;
    }

    const { i, range, ranges } = locate();
    const pageIndex = linePages[lineIndex] ?? 0;
    if (clear) console.clear();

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
    floatOffset = 0;
    applyState(bookmarkCache[bookmarkKey]);
    if (isRowMode()) {
      if (displayMode === "element" && !resolveElement()) startPicker();
      positionFloat();
    }
    lineMode ? renderLines(false) : render(false);
    return status();
  }

  function renderRowMode() {
    if (displayMode === "float") renderOverlay();
    else renderElement();
  }

  const flowStep = () => displayMode === "float" ? rowsStep() : 1;

  // 切章时追加新章开头，不清屏
  function appendChapter(index, ranges) {
    if (isRowMode()) return renderRowMode();
    log(`── 第 ${index + 1} / ${ranges.length} 章 · ${ranges[index].title} ──`, MUTED);
    pageGroup(linePages[lineIndex] ?? 0, lineIndex);
    log(lines[lineIndex]);
  }

  function next() {
    if (isRowMode()) {
      const nextStart = floatRowIndex + flowStep();
      if (nextStart < floatRows.length) {
        floatRowIndex = nextStart;
        syncFloatPosition();
        renderRowMode();
        saveProgress();
      }
      return status();
    }
    if (lineMode) {
      if (lineIndex < lines.length - 1) {
        const { i: chapterBefore } = locate();
        const pageBefore = linePages[lineIndex] ?? 0;
        lineIndex++;
        const { i: chapterAfter, ranges } = locate();
        if (chapterAfter !== chapterBefore) appendChapter(chapterAfter, ranges);
        // 同章跨页时清屏重绘，让折叠区显示当前页；同页内追加输出避免闪烁
        else if ((linePages[lineIndex] ?? 0) !== pageBefore) renderLines();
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
    if (isRowMode()) {
      const prevStart = Math.max(0, floatRowIndex - flowStep());
      if (prevStart !== floatRowIndex) {
        floatRowIndex = prevStart;
        syncFloatPosition();
        renderRowMode();
        saveProgress();
      }
      return status();
    }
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

    if (isRowMode()) {
      if (index >= 0 && index < floatRows.length) {
        floatRowIndex = index;
        syncFloatPosition();
        renderRowMode();
        saveProgress();
      }
      return status();
    }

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
    if (isRowMode()) {
      lineIndex = next.start;
      floatOffset = 0;
      floatRowIndex = findFloatRow(lineIndex, 0);
      syncFloatPosition();
      renderRowMode();
    } else if (lineMode) {
      lineIndex = next.start;
      appendChapter(i + 1, ranges);
    } else {
      currentPage = next.start;
      render(false);
    }
    saveProgress();
    return status();
  }

  // 清屏：清除前面显示的文字，逐行模式下保留当前行
  function clearConsole() {
    if (isRowMode()) renderRowMode();
    else {
      console.clear();
      if (lineMode && lines.length) log(lines[lineIndex]);
    }
    return status();
  }

  function prevChapter() {
    const { i, ranges } = locate();
    if (i <= 0) return status();

    const start = ranges[i - 1].start;
    if (isRowMode()) {
      lineIndex = start;
      floatOffset = 0;
      floatRowIndex = findFloatRow(lineIndex, 0);
      syncFloatPosition();
      renderRowMode();
    } else if (lineMode) {
      lineIndex = start;
      appendChapter(i - 1, ranges);
    } else {
      currentPage = start;
      render(false);
    }
    saveProgress();
    return status();
  }

  function setLineMode(on) {
    const target = Boolean(on);
    if (displayMode !== "console" && !target) return status(); // 悬浮窗 / 网页元素模式只支持逐行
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

  // 网页元素模式下重新选择输出元素
  function pickElement() {
    if (displayMode !== "element") return status();
    if (!picking) startPicker();
    return status();
  }

  // 悬浮模式下显示 / 隐藏悬浮层（页面快捷键 Alt+V，或扩展命令 toggleOverlay）
  function toggleOverlay() {
    if (displayMode !== "float") return status();
    overlayHidden = !overlayHidden;
    if (overlayHost) overlayHost.style.display = overlayHidden ? "none" : "";
    if (!overlayHidden) renderOverlay();
    return status();
  }

  function setDisplay(value) {
    const target = value === "float" || value === "element" ? value : "console";
    if (target === displayMode) return status();
    if (displayMode === "element" && target !== "element") {
      stopPicker();
      restoreElement();
    }
    if (target === "console") {
      displayMode = "console";
      overlayHidden = false;
      removeOverlay();
      lineMode ? renderLines() : render();
    } else if (target === "float") {
      if (!lineMode) {
        // 切到悬浮窗时强制逐行，并定位到当前页对应的小行
        const k = linePages.findIndex((p) => p >= currentPage);
        lineIndex = k >= 0 ? k : Math.max(0, lines.length - 1);
        lineMode = true;
      }
      displayMode = "float";
      overlayHidden = false;
      floatOffset = 0;
      positionFloat();
      renderOverlay();
    } else {
      if (!lineMode) {
        const k = linePages.findIndex((p) => p >= currentPage);
        lineIndex = k >= 0 ? k : Math.max(0, lines.length - 1);
        lineMode = true;
      }
      displayMode = "element";
      overlayHidden = false;
      removeOverlay();
      floatOffset = 0;
      if (resolveElement()) {
        positionFloat();
        renderElement();
      } else {
        startPicker();
      }
    }
    saveProgress();
    return status();
  }

  window.reader = { load, next, prev, go, nextChapter, prevChapter, clear: clearConsole, setLineMode, setDisplay, toggleOverlay, pickElement, status };

  // 悬浮模式下 Alt+V 快速显示 / 隐藏悬浮层（页面内快捷键，不占扩展命令的 4 个默认键位）
  window.addEventListener("keydown", (e) => {
    if (displayMode !== "float" || !e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
    if (e.code === "KeyV" || e.key.toLowerCase() === "v") {
      e.preventDefault();
      toggleOverlay();
    }
  }, true);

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
    } else if (e.data?.source === "k-reader-prefs") {
      applyPrefs(e.data.value);
    }
  });

  log("阅读器已初始化！", MUTED);
  log("使用 reader.load('书名', '书籍正文') 加载书籍。", MUTED);
})();
