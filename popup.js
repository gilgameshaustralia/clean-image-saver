const pickBtn = document.getElementById("pickBtn");
const formatSelect = document.getElementById("formatSelect");
const corsToggle = document.getElementById("corsToggle");
const corsStatus = document.getElementById("corsStatus");

const OPTIONAL_ORIGIN = { origins: ["<all_urls>"] };

function renderCorsState(granted) {
  corsToggle.checked = granted;
  if (granted) {
    corsStatus.textContent =
      "Enabled (100% local). Strict image hosts can now be packed into ZIPs and converted.";
    corsStatus.classList.add("enabled");
  } else {
    corsStatus.textContent =
      "Off (minimal permissions). Opt in to fetch strict hosts locally for 100%-in-ZIP batches & format conversion.";
    corsStatus.classList.remove("enabled");
  }
}

chrome.storage.local.get({ convertFormat: "original" }, (items) => {
  formatSelect.value = items.convertFormat;
});

chrome.permissions.contains(OPTIONAL_ORIGIN, (granted) => {
  renderCorsState(Boolean(granted));
});

formatSelect.addEventListener("change", () => {
  chrome.storage.local.set({ convertFormat: formatSelect.value });
});

corsToggle.addEventListener("change", async () => {
  if (corsToggle.checked) {
    try {
      const granted = await chrome.permissions.request(OPTIONAL_ORIGIN);
      renderCorsState(Boolean(granted));
    } catch (_) {
      renderCorsState(false);
    }
  } else {
    try {
      await chrome.permissions.remove(OPTIONAL_ORIGIN);
      renderCorsState(false);
    } catch (_) {
      chrome.permissions.contains(OPTIONAL_ORIGIN, (granted) => {
        renderCorsState(Boolean(granted));
      });
    }
  }
});

pickBtn.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  chrome.runtime.sendMessage({ type: "INJECT_PICKER", tabId: tab.id }, () => {
    window.close();
  });
});
