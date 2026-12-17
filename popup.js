const pickBtn = document.getElementById("pickBtn");
const formatSelect = document.getElementById("formatSelect");
const subfolderToggle = document.getElementById("subfolderToggle");
const saveAsToggle = document.getElementById("saveAsToggle");
const dimsToggle = document.getElementById("dimsToggle");
const corsToggle = document.getElementById("corsToggle");
const corsStatus = document.getElementById("corsStatus");
const shortcutsLink = document.getElementById("shortcutsLink");

const OPTIONAL_ORIGIN = { origins: ["<all_urls>"] };
const DEFAULT_SETTINGS = {
  convertFormat: "original",
  useSubfolder: false,
  askWhereToSave: false,
  includeDimensions: true
};

function renderCorsState(granted) {
  corsToggle.checked = granted;
  if (granted) {
    corsStatus.textContent =
      "Enabled (100% local). Strict hosts work with 100% ZIPs, Copy PNG, & format conversion.";
    corsStatus.classList.add("enabled");
  } else {
    corsStatus.textContent =
      "Off (minimal permissions). Opt in to fetch strict hosts locally for 100%-in-ZIP batches, Copy PNG, & format conversion.";
    corsStatus.classList.remove("enabled");
  }
}

chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
  formatSelect.value = items.convertFormat;
  subfolderToggle.checked = Boolean(items.useSubfolder);
  saveAsToggle.checked = Boolean(items.askWhereToSave);
  dimsToggle.checked = Boolean(items.includeDimensions);
});

chrome.permissions.contains(OPTIONAL_ORIGIN, (granted) => {
  renderCorsState(Boolean(granted));
});

if (chrome.commands && typeof chrome.commands.getAll === "function") {
  chrome.commands.getAll((commands) => {
    const pickerCmd = commands.find((cmd) => cmd.name === "activate-picker");
    if (pickerCmd?.shortcut) {
      shortcutsLink.textContent = `Shortcut: ${pickerCmd.shortcut}`;
    } else {
      shortcutsLink.textContent = "Set shortcut";
    }
  });
}

formatSelect.addEventListener("change", () => {
  chrome.storage.local.set({ convertFormat: formatSelect.value });
});

subfolderToggle.addEventListener("change", () => {
  chrome.storage.local.set({ useSubfolder: subfolderToggle.checked });
});

saveAsToggle.addEventListener("change", () => {
  chrome.storage.local.set({ askWhereToSave: saveAsToggle.checked });
});

dimsToggle.addEventListener("change", () => {
  chrome.storage.local.set({ includeDimensions: dimsToggle.checked });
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

shortcutsLink.addEventListener("click", () => {
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
});

pickBtn.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  chrome.runtime.sendMessage({ type: "INJECT_PICKER", tabId: tab.id }, () => {
    window.close();
  });
});
