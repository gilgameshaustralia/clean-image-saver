// Clean Image Saver v0.3.0 — Manifest V3 Service Worker
// Privacy-first: no telemetry, no remote servers, zero broad host permissions by default.

const CONTEXT_MENU_ID = "clean-image-saver-save";
const pendingFallbacks = new Map();

const DEFAULT_SETTINGS = {
  convertFormat: "original",
  useSubfolder: false,
  askWhereToSave: false,
  includeDimensions: true
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: "Save Full-Res Image (Clean Image Saver)",
      contexts: ["image", "page", "link"]
    });
  });

  chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
    chrome.storage.local.set({ ...DEFAULT_SETTINGS, ...items });
  });
});

chrome.downloads.onChanged.addListener((delta) => {
  if (!pendingFallbacks.has(delta.id)) return;

  if (delta.state?.current === "complete") {
    pendingFallbacks.delete(delta.id);
    return;
  }

  if (delta.state?.current === "interrupted") {
    const fallback = pendingFallbacks.get(delta.id);
    pendingFallbacks.delete(delta.id);

    if (delta.error?.current === "USER_CANCELED") return;

    chrome.downloads.download({
      url: fallback.originalUrl,
      filename: fallback.filename,
      saveAs: fallback.saveAs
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

  if (message?.type === "OPEN_TAB" && message.url) {
    chrome.tabs.create({ url: message.url, active: false })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "FETCH_PNG_FOR_CLIPBOARD" && message.url) {
    handleFetchPngForClipboard({
      url: message.url,
      originalUrl: message.originalUrl || message.url,
      upgradedLabel: message.upgradedLabel || null
    })
      .then((res) => sendResponse(res))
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

  if (message?.type === "DOWNLOAD_BATCH" && Array.isArray(message.items) && message.items.length > 0) {
    handleBatchDownload({
      items: message.items,
      pageUrl: sender?.tab?.url || ""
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

async function getSettings() {
  return await chrome.storage.local.get(DEFAULT_SETTINGS);
}

function upgradeImageUrl(rawUrl) {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return { url: rawUrl, label: null };
  }

  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();

    if (host === "pbs.twimg.com" && u.pathname.startsWith("/media/")) {
      if (u.searchParams.get("name") !== "orig") {
        u.searchParams.set("name", "orig");
        return { url: u.toString(), label: "X/Twitter orig" };
      }
      return { url: rawUrl, label: null };
    }

    if (host === "i.pinimg.com") {
      const nextPath = u.pathname.replace(/^\/(\d+x\d*|\d+x|originals)\//i, "/originals/");
      if (nextPath !== u.pathname) {
        u.pathname = nextPath;
        return { url: u.toString(), label: "Pinterest original" };
      }
      return { url: rawUrl, label: null };
    }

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

    if (host === "static.wikia.nocookie.net" && /\/revision\/latest\/scale-to-width-down\//i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/revision\/latest\/.*$/i, "/revision/latest");
      return { url: u.toString(), label: "Wikia full-res" };
    }
  } catch (_) {}

  return { url: rawUrl, label: null };
}

function mimeToExt(mime) {
  const m = (mime || "").toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("webp")) return "webp";
  if (m.includes("avif")) return "avif";
  if (m.includes("gif")) return "gif";
  if (m.includes("svg")) return "svg";
  return "";
}

function buildCleanFilename(imageUrl, pageUrl, forcedExt, width, height, settings, indexSuffix = "") {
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
  const dims = settings?.includeDimensions && width && height ? `_${width}x${height}` : "";
  const stamp = indexSuffix || Date.now().toString().slice(-5);
  const name = `${host}_${base}${dims}_${stamp}.${ext}`;
  return settings?.useSubfolder ? `CleanImageSaver/${name}` : name;
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipUint8Array(files) {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.data;
    const crc = crc32(data);
    const size = data.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + size;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLength = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

async function fetchImageBytes(url, convertFormat) {
  let response = await fetch(url);
  if (!response.ok && (response.status === 401 || response.status === 403)) {
    response = await fetch(url, { credentials: "include" });
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();

  if (convertFormat !== "original") {
    const targetMime = convertFormat === "png" ? "image/png" : "image/jpeg";
    const targetExt = convertFormat === "png" ? "png" : "jpg";
    if (blob.type !== targetMime) {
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
      const bytes = new Uint8Array(await convertedBlob.arrayBuffer());
      return {
        bytes,
        mime: targetMime,
        ext: targetExt,
        width: bitmap.width,
        height: bitmap.height,
        converted: true
      };
    }
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    bytes,
    mime: blob.type || "application/octet-stream",
    ext: mimeToExt(blob.type),
    width: null,
    height: null,
    converted: false
  };
}

async function handleFetchPngForClipboard({ url, originalUrl, upgradedLabel }) {
  const hasCorsFree = await chrome.permissions.contains({ origins: ["<all_urls>"] });
  const isUpgraded = Boolean(upgradedLabel && originalUrl && url !== originalUrl);
  const urlsToTry = isUpgraded ? [url, originalUrl] : [url];

  for (let i = 0; i < urlsToTry.length; i++) {
    try {
      const fetched = await fetchImageBytes(urlsToTry[i], "png");
      return {
        ok: true,
        pngBase64: bytesToBase64(fetched.bytes),
        upgraded: i === 0 && isUpgraded,
        upgradedLabel: i === 0 ? upgradedLabel : null
      };
    } catch (_) {}
  }

  return {
    ok: false,
    corsBlocked: !hasCorsFree,
    error: "Host blocked clipboard fetch"
  };
}

async function handleDownloadRequest({ url, originalUrl, upgradedLabel, pageUrl, width, height }) {
  const settings = await getSettings();
  const isUpgraded = Boolean(upgradedLabel && originalUrl && url !== originalUrl);

  if (settings.convertFormat !== "original" && url.startsWith("http")) {
    const urlsToTry = isUpgraded ? [url, originalUrl] : [url];
    for (let i = 0; i < urlsToTry.length; i++) {
      const candidateUrl = urlsToTry[i];
      try {
        const fetched = await fetchImageBytes(candidateUrl, settings.convertFormat);
        if (fetched.converted) {
          const filename = buildCleanFilename(
            candidateUrl,
            pageUrl,
            fetched.ext,
            fetched.width || width,
            fetched.height || height,
            settings
          );
          const dataUrl = `data:${fetched.mime};base64,${bytesToBase64(fetched.bytes)}`;
          const downloadId = await chrome.downloads.download({
            url: dataUrl,
            filename,
            saveAs: settings.askWhereToSave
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
      } catch (_) {}
    }
  }

  const filename = buildCleanFilename(url, pageUrl, "", width, height, settings);
  const downloadId = await chrome.downloads.download({
    url,
    filename,
    saveAs: settings.askWhereToSave
  });

  if (isUpgraded) {
    const fallbackFilename = buildCleanFilename(originalUrl, pageUrl, "", width, height, settings);
    pendingFallbacks.set(downloadId, {
      originalUrl,
      filename: fallbackFilename,
      saveAs: settings.askWhereToSave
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

async function handleBatchDownload({ items, pageUrl }) {
  const settings = await getSettings();
  const hasCorsFree = await chrome.permissions.contains({ origins: ["<all_urls>"] });

  if (items.length === 1) {
    const one = items[0];
    const singleRes = await handleDownloadRequest({
      url: one.url,
      originalUrl: one.originalUrl || one.url,
      upgradedLabel: one.upgradedLabel || null,
      pageUrl,
      width: one.width,
      height: one.height
    });
    return { ...singleRes, zippedCount: 0, fallbackCount: 1, hasCorsFree };
  }

  const zipEntries = [];
  const usedNames = new Set();
  const corsFallbacks = [];
  // Inside the ZIP, keep flat filenames without CleanImageSaver/ subfolder prefix
  const innerSettings = { ...settings, useSubfolder: false };

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const originalUrl = item.originalUrl || item.url;
    const isUpgraded = Boolean(item.upgradedLabel && item.url !== originalUrl);
    const urlsToTry = isUpgraded ? [item.url, originalUrl] : [item.url];

    let fetched = null;
    let finalUrl = item.url;

    for (const candidateUrl of urlsToTry) {
      try {
        fetched = await fetchImageBytes(candidateUrl, settings.convertFormat);
        finalUrl = candidateUrl;
        break;
      } catch (_) {}
    }

    if (fetched) {
      let name = buildCleanFilename(
        finalUrl,
        pageUrl,
        fetched.ext,
        fetched.width || item.width,
        fetched.height || item.height,
        innerSettings,
        String(idx + 1).padStart(2, "0")
      );
      let dedup = 1;
      while (usedNames.has(name)) {
        const dot = name.lastIndexOf(".");
        name = dot > 0
          ? `${name.slice(0, dot)}_${dedup}${name.slice(dot)}`
          : `${name}_${dedup}`;
        dedup++;
      }
      usedNames.add(name);
      zipEntries.push({ name, data: fetched.bytes });
    } else {
      corsFallbacks.push(item);
    }
  }

  let zippedCount = 0;
  let fallbackCount = 0;

  if (zipEntries.length >= 2) {
    const zipBytes = buildZipUint8Array(zipEntries);
    const zipDataUrl = `data:application/zip;base64,${bytesToBase64(zipBytes)}`;
    let host = "images";
    try {
      host = new URL(pageUrl || items[0].url)
        .hostname.replace(/^www\./, "")
        .replace(/[^a-z0-9.-]/gi, "_");
    } catch (_) {}
    const stamp = Date.now().toString().slice(-5);
    const zipBase = `${host}_batch_${zipEntries.length}_images_${stamp}.zip`;
    const zipFilename = settings.useSubfolder ? `CleanImageSaver/${zipBase}` : zipBase;

    await chrome.downloads.download({
      url: zipDataUrl,
      filename: zipFilename,
      saveAs: settings.askWhereToSave
    });
    zippedCount = zipEntries.length;
  } else if (zipEntries.length === 1) {
    const only = zipEntries[0];
    const ext = only.name.split(".").pop()?.toLowerCase() || "png";
    const mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
    const dataUrl = `data:${mime};base64,${bytesToBase64(only.data)}`;
    const outName = settings.useSubfolder ? `CleanImageSaver/${only.name}` : only.name;
    await chrome.downloads.download({
      url: dataUrl,
      filename: outName,
      saveAs: settings.askWhereToSave
    });
    fallbackCount += 1;
  }

  for (const item of corsFallbacks) {
    try {
      await handleDownloadRequest({
        url: item.url,
        originalUrl: item.originalUrl || item.url,
        upgradedLabel: item.upgradedLabel || null,
        pageUrl,
        width: item.width,
        height: item.height
      });
      fallbackCount += 1;
    } catch (_) {}
  }

  return {
    ok: zippedCount > 0 || fallbackCount > 0,
    zippedCount,
    fallbackCount,
    hasCorsFree
  };
}
