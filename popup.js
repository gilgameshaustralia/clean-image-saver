const pickBtn = document.getElementById("pickBtn");
const formatSelect = document.getElementById("formatSelect");

chrome.storage.local.get({ convertFormat: "original" }, (items) => {
  formatSelect.value = items.convertFormat;
});

formatSelect.addEventListener("change", () => {
  chrome.storage.local.set({ convertFormat: formatSelect.value });
});

pickBtn.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  chrome.runtime.sendMessage({ type: "INJECT_PICKER", tabId: tab.id }, () => {
    window.close();
  });
});
