chrome.commands.onCommand.addListener((command) => {
  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
    if (tab) chrome.tabs.sendMessage(tab.id, { type: command }).catch(() => {});
  });
});

// 首次安装时打开功能指引页
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") chrome.tabs.create({ url: chrome.runtime.getURL("guide.html") });
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === "closeGuide" && sender.tab?.id != null) chrome.tabs.remove(sender.tab.id);
});
