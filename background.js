// Clean Image Saver — Manifest V3 Service Worker
// Privacy-first: no telemetry, no remote servers, no <all_urls> host permissions.

const CONTEXT_MENU_ID = "clean-image-saver-save";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: CONTEXT_MENU_ID,
    title: "Save Full-Res Image (Clean Image Saver)",
    contexts: ["image", "page", "link"]
  });

  chrome.storage.local.get({ convertFormat: "original" }, (items) => {
    if (!items.convertFormat) {
      chrome.storage.local.set({ convertFormat: "original" });
    }
  });
});

// Keyboard shortcut (Alt+Shift+S) triggers the on-demand overlay-piercing picker
chrome.commands.onCommand.addListener(async (command) => {
  if (command === "activate-picker") {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      injectPicker(tab.id);
    }
  }
});

// Context menu click handler
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab?.id) return;

  const isGoogleImages =
    typeof tab.url === "string" &&
    /^https?:\/\/(www\.)?google\.[^/]+\/search/i.test(tab.url);

  const srcUrl = info.srcUrl || "";
  const isThumbnailOrMissing =
    !srcUrl ||
    srcUrl.startsWith("data:") ||
    /encrypted-tbn\d*\.gstatic\.com/i.test(srcUrl) ||
    isGoogleImages;

  // If Chrome couldn't see an <img> (due to an overlay like Instagram) OR we're on Google Images,
  // inject the on-demand picker so the user gets the true full-resolution underlying source.
  if (isThumbnailOrMissing) {
    injectPicker(tab.id);
    return;
  }

  await handleDownloadRequest({ url: srcUrl, pageUrl: tab.url || "" });
});

// Messages from popup.js and picker.js
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "INJECT_PICKER" && message.tabId) {
    injectPicker(message.tabId)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "DOWNLOAD_IMAGE" && message.url) {
    handleDownloadRequest({
      url: message.url,
      pageUrl: sender?.tab?.url || "",
      width: message.width,
      height: message.height
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});

async function injectPicker(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["picker.js"]
  });
}

function buildCleanFilename(imageUrl, pageUrl, forcedExt, width, height) {
  let host = "image";
  try {
    host = new URL(pageUrl || imageUrl).hostname.replace(/^www\./, "").replace(/[^a-z0-9.-]/gi, "_");
  } catch (_) {}

  let base = "saved";
  let ext = forcedExt || "";
  try {
    const u = new URL(imageUrl);
    const lastSeg = u.pathname.split("/").filter(Boolean).pop() || "image";
    const cleanSeg = decodeURIComponent(lastSeg).replace(/[^a-z0-9._-]/gi, "_");
    const dotIdx = cleanSeg.lastIndexOf(".");
    if (dotIdx > 0 && dotIdx < cleanSeg.length - 1) {
      base = cleanSeg.slice(0, dotIdx).slice(0, 40);
      if (!ext) {
        const rawExt = cleanSeg.slice(dotIdx + 1).toLowerCase();
        if (/^(png|jpe?g|webp|avif|gif|svg)$/.test(rawExt)) {
          ext = rawExt === "jpeg" ? "jpg" : rawExt;
        }
      }
    } else {
      base = cleanSeg.slice(0, 40);
    }
  } catch (_) {}

  if (!ext) ext = "png";
  const dims = width && height ? `_${width}x${height}` : "";
  const stamp = Date.now().toString().slice(-5);
  return `${host}_${base}${dims}_${stamp}.${ext}`;
}

async function convertIfNeeded(url, convertFormat) {
  if (convertFormat === "original") return null;

  // Only attempt local conversion for webp/avif or unknown extensions
  const targetMime = convertFormat === "png" ? "image/png" : "image/jpeg";
  const targetExt = convertFormat === "png" ? "png" : "jpg";

  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();

  // Skip conversion if already in desired format
  if (blob.type === targetMime) return null;

  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d");
  if (targetMime === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, bitmap.width, bitmap.height);
  }
  ctx.drawImage(bitmap, 0, 0);
  const convertedBlob = await canvas.convertToBlob({
    type: targetMime,
    quality: 0.94
  });

  // Convert blob to data URL (MV3 service workers don't support URL.createObjectURL)
  const buffer = await convertedBlob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const dataUrl = `data:${targetMime};base64,${btoa(binary)}`;
  return { dataUrl, ext: targetExt, width: bitmap.width, height: bitmap.height };
}

async function handleDownloadRequest({ url, pageUrl, width, height }) {
  const { convertFormat } = await chrome.storage.local.get({ convertFormat: "original" });

  // Try local conversion if requested; gracefully fall back to direct chrome.downloads
  // if the image host blocks cross-origin fetch (CORS).
  if (convertFormat !== "original" && url.startsWith("http")) {
    try {
      const converted = await convertIfNeeded(url, convertFormat);
      if (converted) {
        const filename = buildCleanFilename(
          url,
          pageUrl,
          converted.ext,
          converted.width || width,
          converted.height || height
        );
        const downloadId = await chrome.downloads.download({
          url: converted.dataUrl,
          filename,
          saveAs: false
        });
        return { ok: true, downloadId, converted: true };
      }
    } catch (_) {
      // Fallback to direct download below
    }
  }

  const filename = buildCleanFilename(url, pageUrl, "", width, height);
  const downloadId = await chrome.downloads.download({
    url,
    filename,
    saveAs: false
  });
  return { ok: true, downloadId, converted: false };
}
