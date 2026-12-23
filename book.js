// 把 txt / epub 文件解析成 { title, text, chapters }
window.readBook = async (file) => {
  if (/\.epub$/i.test(file.name)) {
    return epub(await file.arrayBuffer(), file.name);
  }

  let text = await file.text();
  // UTF-8 解码失败（出现替换字符）时按 GBK 重新解码
  if (text.includes("\uFFFD")) {
    text = new TextDecoder("gbk").decode(await file.arrayBuffer());
  }
  const title = file.name.replace(/\.txt$/i, "");
  return { title, text, chapters: txtChapters(title, text) };
};

// 纯文本按短标题行切分章节（无明显标题时整本算一章）
function txtChapters(title, text) {
  const lines = text.split(/\r?\n/);
  const marks = [];
  lines.forEach((line, i) => {
    const s = line.trim();
    if (s.length >= 2 && s.length <= 20 && !/[。，、！？；：,.;!?:：「」『』（）()《》]/.test(s) && !s.startsWith("【")) {
      marks.push(i);
    }
  });
  if (!marks.length) return [{ title, text }];

  const chapters = [];
  const head = lines.slice(0, marks[0]).join("\n").trim();
  if (head) chapters.push({ title, text: head });

  marks.forEach((start, k) => {
    const end = k + 1 < marks.length ? marks[k + 1] : lines.length;
    const body = lines.slice(start, end).join("\n").trim();
    if (body) chapters.push({ title: lines[start].trim(), text: body });
  });
  return chapters;
}

// EPUB 就是 ZIP：用浏览器自带的 DecompressionStream 解压，不引入依赖
async function unzip(buf) {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  let eocd = buf.byteLength - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("不是有效的 EPUB（ZIP）文件");

  const count = view.getUint16(eocd + 10, true);
  const files = new Map();

  for (let pos = view.getUint32(eocd + 16, true), i = 0; i < count; i++) {
    const method = view.getUint16(pos + 10, true);
    const size = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const local = view.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    files.set(name, { method, data: bytes.subarray(start, start + size) });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

async function read(files, name) {
  const { method, data } = files.get(name);
  if (method === 0) return new TextDecoder().decode(data);

  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

const BLOCK = new Set([
  "p", "div", "h1", "h2", "h3", "h4", "h5", "h6",
  "li", "tr", "section", "article", "blockquote", "pre"
]);

function toText(node) {
  let out = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      out += child.nodeValue;
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const tag = child.localName.toLowerCase();
      if (tag === "script" || tag === "style") continue;
      if (tag === "br") out += "\n";
      else out += BLOCK.has(tag) ? `\n${toText(child)}\n` : toText(child);
    }
  }
  return out;
}

async function epub(buf, fileName) {
  const files = await unzip(buf);
  if (files.has("META-INF/encryption.xml")) {
    throw new Error("该 EPUB 已加密（DRM），无法解析");
  }

  const parser = new DOMParser();
  const container = parser.parseFromString(await read(files, "META-INF/container.xml"), "application/xml");
  const opfPath = container.querySelector("rootfile").getAttribute("full-path");
  const opf = parser.parseFromString(await read(files, opfPath), "application/xml");

  const items = new Map(
    [...opf.getElementsByTagName("item")].map((item) => [
      item.getAttribute("id"),
      { href: item.getAttribute("href"), type: item.getAttribute("media-type") }
    ])
  );

  const chapters = [];
  for (const ref of opf.getElementsByTagName("itemref")) {
    const item = items.get(ref.getAttribute("idref"));
    if (item?.type !== "application/xhtml+xml") continue;

    const path = decodeURIComponent(new URL(item.href, "file:///" + opfPath).pathname.slice(1));
    if (!files.has(path)) continue;

    const doc = new DOMParser().parseFromString(await read(files, path), "text/html");
    const text = toText(doc.body)
      .replace(/[ \t\u00a0\u3000]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!text) continue;

    const heading = doc.querySelector("h1,h2,h3,h4,h5,h6")?.textContent.trim();
    const chapterTitle = (doc.querySelector("title")?.textContent || heading || text.split("\n")[0]).trim();
    chapters.push({ title: chapterTitle, text });
  }

  const dcTitle = opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "title")[0];
  return {
    title: dcTitle?.textContent || fileName.replace(/\.epub$/i, ""),
    text: chapters.map((c) => c.text).join("\n\n"),
    chapters
  };
}
