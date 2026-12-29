document.getElementById("close").onclick = () => chrome.runtime.sendMessage({ type: "closeGuide" });
