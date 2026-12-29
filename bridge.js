// 运行在 ISOLATED world：把 popup 的指令转发给页面里的 reader
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const id = Math.random().toString(36).slice(2);

  const onMessage = (e) => {
    if (e.data?.source !== "k-reader" || e.data?.id !== id) return;
    window.removeEventListener("message", onMessage);
    sendResponse(e.data.result);
  };

  window.addEventListener("message", onMessage);
  window.postMessage({ ...msg, source: "k-reader-bridge", id }, "*");
  return true;
});

// ---- 跨标签页 / 跨浏览器重启的阅读进度（chrome.storage.local） ----
const BOOKMARK_PREFIX = "k-reader:bookmark:";
const PREFS_KEY = "k-reader:prefs";

// 页面加载时把已保存的进度和显示偏好推给 reader
chrome.storage.local.get(null).then((all) => {
  const bookmarks = {};
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith(BOOKMARK_PREFIX)) bookmarks[key] = value;
  }
  window.postMessage({ source: "k-reader-bookmarks", bookmarks }, "*");
  if (all[PREFS_KEY]) window.postMessage({ source: "k-reader-prefs", value: all[PREFS_KEY] }, "*");
});

// reader 保存进度
window.addEventListener("message", (e) => {
  if (e.data?.source !== "k-reader-store" || e.data.action !== "set") return;
  const { key, value } = e.data;
  if (typeof key === "string" && (key.startsWith(BOOKMARK_PREFIX) || key === PREFS_KEY)) {
    chrome.storage.local.set({ [key]: value });
  }
});

// 其他标签页改动进度或偏好时同步给当前标签页
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const [key, change] of Object.entries(changes)) {
    if (key === PREFS_KEY) window.postMessage({ source: "k-reader-prefs", value: change.newValue || null }, "*");
    else if (key.startsWith(BOOKMARK_PREFIX)) window.postMessage({ source: "k-reader-bookmark", key, value: change.newValue || null }, "*");
  }
});
