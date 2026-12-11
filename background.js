// Clean Image Saver v0.2.0 — Manifest V3 Service Worker
// Privacy-first: no telemetry, no remote servers, no <all_urls> host permissions.

const CONTEXT_MENU_ID = "clean-image-saver-save";

// Track upgraded downloads so we can automatically fall back to the original URL if an upgraded URL fails
const pendingFallbacks = new Map();

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: "Save Full-Res Image (Clean Image Saver)",
      contexts: ["image", "page", "link"]
    });
  });

  chrome.storage.local.get({ convertFormat: "original" }, (items) => {
    if (!items.convertFormat) {
      chrome.storage.local.set({ convertFormat: "original" });
    }
  });
});

// Automatic fallback listener: if an upgraded CDN URL fails to download (e.g. 404), retry original URL
chrome.downloads.onChanged.addListener((delta) => {
  if (!pendingFallbacks.has(delta.id)) return;

  if (delta.state?.current === "complete") {
    pendingFallbacks.delete(delta.id);
    return;
  }

  if (delta.state?.current === "interrupted") {
    const fallback = pendingFallbacks.get(delta.id);
    pendingFallbacks.delete(delta.id);

    // Don't retry if the user manually canceled the download
    if (delta.error?.current === "USER_CANCELED") return;

    chrome.downloads.download({
      url: fallback.originalUrl,
      filename: fallback.filename,
      saveAs: false
    }).catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "activate-picker") {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      injectPicker(tab.id);
    }
  }
});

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

  if (isThumbnailOrMissing) {
    injectPicker(tab.id);
    return;
  }

  const upgraded = upgradeImageUrl(srcUrl);
  await handleDownloadRequest({
    url: upgraded.url,
    originalUrl: srcUrl,
    upgradedLabel: upgraded.label,
    pageUrl: tab.url || ""
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "INJECT_PICKER" && message.tabId) {
    injectPicker(message.tabId)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "DOWNLOAD_IMAGE" && message.url) {
    const originalUrl = message.originalUrl || message.url;
    const upgraded = message.upgradedLabel
      ? { url: message.url, label: message.upgradedLabel }
      : upgradeImageUrl(originalUrl);

    handleDownloadRequest({
      url: upgraded.url,
      originalUrl,
      upgradedLabel: upgraded.label,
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

/**
 * Pure-JS CDN URL upgrader (mirrors picker.js for context-menu direct saves).
 * Returns { url, label } where label is null if unchanged.
 */
function upgradeImageUrl(rawUrl) {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return { url: rawUrl, label: null };
  }

  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();

    // 1. X / Twitter (pbs.twimg.com/media/...)
    if (host === "pbs.twimg.com" && u.pathname.startsWith("/media/")) {
      if (u.searchParams.get("name") !== "orig") {
        u.searchParams.set("name", "orig");
        return { url: u.toString(), label: "X/Twitter orig" };
      }
      return { url: rawUrl, label: null };
    }

    // 2. Pinterest (i.pinimg.com/236x/... -> /originals/...)
    if (host === "i.pinimg.com") {
      const nextPath = u.pathname.replace(/^\/(\d+x\d*|\d+x|originals)\//i, "/originals/");
      if (nextPath !== u.pathname) {
        u.pathname = nextPath;
        return { url: u.toString(), label: "Pinterest original" };
      }
      return { url: rawUrl, label: null };
    }

    // 3. Shopify (cdn.shopify.com or /cdn/shop/files/ or /cdn/shop/products/)
    if (
      host === "cdn.shopify.com" ||
      /\/cdn\/shop\/(files|products|articles)\//i.test(u.pathname)
    ) {
      let changed = false;
      if (u.searchParams.has("width") || u.searchParams.has("height")) {
        u.searchParams.delete("width");
        u.searchParams.delete("height");
        changed = true;
      }
      const strippedPath = u.pathname.replace(
        /_(\d*x\d*(_crop_[a-z]+)?|pico|icon|thumb|small|compact|medium|large|grande|master)(\.[a-z0-9]+)$/i,
        "$3"
      );
      if (strippedPath !== u.pathname) {
        u.pathname = strippedPath;
        changed = true;
      }
      if (changed) {
        return { url: u.toString(), label: "Shopify full-res" };
      }
      return { url: rawUrl, label: null };
    }

    // 4. WordPress (wp-content/uploads/...-1024x768.jpg or i0.wp.com resize params)
    if (/\/wp-content\/uploads\//i.test(u.pathname) || /^i\d\.wp\.com$/i.test(host)) {
      let changed = false;
      for (const param of ["w", "h", "resize", "fit", "quality"]) {
        if (u.searchParams.has(param)) {
          u.searchParams.delete(param);
          changed = true;
        }
      }
      const strippedPath = u.pathname.replace(/-\d{2,5}x\d{2,5}(\.[a-z0-9]+)$/i, "$1");
      if (strippedPath !== u.pathname) {
        u.pathname = strippedPath;
        changed = true;
      }
      if (changed) {
        return { url: u.toString(), label: "WordPress full-res" };
      }
      return { url: rawUrl, label: null };
    }

    // 5. Fandom / Wikia
    if (host === "static.wikia.nocookie.net" && /\/revision\/latest\/scale-to-width-down\//i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/revision\/latest\/.*$/i, "/revision/latest");
      return { url: u.toString(), label: "Wikia full-res" };
    }
  } catch (_) {}

  return { url: rawUrl, label: null };
}

function buildCleanFilename(imageUrl, pageUrl, forcedExt, width, height) {
  let host = "image";
  try {
    host = new URL(pageUrl || imageUrl)
      .hostname.replace(/^www\./, "")
      .replace(/[^a-z0-9.-]/gi, "_");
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
      if (!ext) {
        const fmt = (u.searchParams.get("format") || "").toLowerCase();
        if (/^(png|jpe?g|webp|avif|gif)$/.test(fmt)) {
          ext = fmt === "jpeg" ? "jpg" : fmt;
        }
      }
    }
  } catch (_) {}

  if (!ext) ext = "png";
  const dims = width && height ? `_${width}x${height}` : "";
  const stamp = Date.now().toString().slice(-5);
  return `${host}_${base}${dims}_${stamp}.${ext}`;
}

async function convertIfNeeded(url, convertFormat) {
  if (convertFormat === "original") return null;

  const targetMime = convertFormat === "png" ? "image/png" : "image/jpeg";
  const targetExt = convertFormat === "png" ? "png" : "jpg";

  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();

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

async function handleDownloadRequest({ url, originalUrl, upgradedLabel, pageUrl, width, height }) {
  const { convertFormat } = await chrome.storage.local.get({ convertFormat: "original" });
  const isUpgraded = Boolean(upgradedLabel && originalUrl && url !== originalUrl);

  // If local conversion is enabled, try upgraded URL first, then original URL if upgraded fails
  if (convertFormat !== "original" && url.startsWith("http")) {
    const urlsToTry = isUpgraded ? [url, originalUrl] : [url];
    for (let i = 0; i < urlsToTry.length; i++) {
      const candidateUrl = urlsToTry[i];
      try {
        const converted = await convertIfNeeded(candidateUrl, convertFormat);
        if (converted) {
          const filename = buildCleanFilename(
            candidateUrl,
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
          return {
            ok: true,
            downloadId,
            converted: true,
            upgraded: i === 0 && isUpgraded,
            upgradedLabel: i === 0 ? upgradedLabel : null
          };
        }
        break;
      } catch (_) {
        // Try next candidate or fall through to direct chrome.downloads
      }
    }
  }

  const filename = buildCleanFilename(url, pageUrl, "", width, height);
  const downloadId = await chrome.downloads.download({
    url,
    filename,
    saveAs: false
  });

  // Register automatic fallback in case the upgraded CDN URL 404s
  if (isUpgraded) {
    const fallbackFilename = buildCleanFilename(originalUrl, pageUrl, "", width, height);
    pendingFallbacks.set(downloadId, {
      originalUrl,
      filename: fallbackFilename
    });
  }

  return {
    ok: true,
    downloadId,
    converted: false,
    upgraded: isUpgraded,
    upgradedLabel
  };
}
