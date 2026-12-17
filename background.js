// Clean Image Saver v0.3.0 — Manifest V3 Service Worker
// Privacy-first: no telemetry, no remote servers, zero broad host permissions by default.

importScripts("url-upgrader.js", "blob-store.js");

const upgradeImageUrl = globalThis.__cleanImageSaverUpgradeUrl;
const blobStore = globalThis.__cleanImageSaverBlobStore;

const CONTEXT_MENU_ID = "clean-image-saver-save";
const FALLBACK_KEY_PREFIX = "fallback_";
const BLOB_KEY_PREFIX = "blob_";
let creatingOffscreen = null;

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

  blobStore.clearBlobs().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  blobStore.clearBlobs().catch(() => {});
});

async function hasOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL("offscreen.html");
  if (typeof chrome.runtime.getContexts === "function") {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl]
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) return;

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification: "Create local Blob URLs for downloading ZIP archives and converted images."
  });

  try {
    await creatingOffscreen;
  } finally {
    creatingOffscreen = null;
  }
}

async function revokeBlobDownload(downloadId) {
  const blobKey = `${BLOB_KEY_PREFIX}${downloadId}`;
  const stored = await chrome.storage.session.get(blobKey);
  const blobUrl = stored[blobKey];
  if (!blobUrl) return;

  await chrome.storage.session.remove(blobKey);

  try {
    await chrome.runtime.sendMessage({
      target: "offscreen",
      type: "REVOKE_BLOB_URL",
      blobUrl
    });
  } catch (_) {}

  try {
    const allSession = await chrome.storage.session.get(null);
    const hasRemainingBlobs = Object.keys(allSession).some((k) => k.startsWith(BLOB_KEY_PREFIX));
    if (!hasRemainingBlobs && (await hasOffscreenDocument())) {
      await chrome.offscreen.closeDocument();
    }
  } catch (_) {}
}

chrome.downloads.onChanged.addListener(async (delta) => {
  const state = delta.state?.current;
  if (state !== "complete" && state !== "interrupted") return;

  await revokeBlobDownload(delta.id);

  const fallbackKey = `${FALLBACK_KEY_PREFIX}${delta.id}`;
  const stored = await chrome.storage.session.get(fallbackKey);
  const fallback = stored[fallbackKey];
  if (!fallback) return;

  await chrome.storage.session.remove(fallbackKey);

  if (state === "interrupted" && delta.error?.current !== "USER_CANCELED") {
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
  if (message?.target === "offscreen") return;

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
    files: ["url-upgrader.js", "picker.js"]
  });
}

async function getSettings() {
  return await chrome.storage.local.get(DEFAULT_SETTINGS);
}

function detectMimeFromBytes(bytes) {
  if (!bytes || bytes.length < 12) return "";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "image/gif";
  }
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70 &&
    bytes[8] === 0x61 && bytes[9] === 0x76 && bytes[10] === 0x69 &&
    (bytes[11] === 0x66 || bytes[11] === 0x73)
  ) {
    return "image/avif";
  }
  return "";
}

function isConvertibleModernFormat(mime) {
  const m = (mime || "").toLowerCase();
  return m === "image/webp" || m === "image/avif";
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
  if (typeof imageUrl === "string" && imageUrl.startsWith("data:")) {
    base = "image";
    if (!ext) {
      const m = imageUrl.match(/^data:([^;,]+)/i);
      if (m) ext = mimeToExt(m[1]);
    }
  } else {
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
  }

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

async function downloadBytesAsFile({ bytes, mime, filename, saveAs }) {
  if (chrome.offscreen && typeof chrome.offscreen.createDocument === "function") {
    const key = `blob-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let blobUrl = null;
    try {
      await blobStore.putBlob(key, new Blob([bytes], { type: mime }));
      await ensureOffscreenDocument();
      const res = await chrome.runtime.sendMessage({
        target: "offscreen",
        type: "CREATE_BLOB_URL",
        key
      });
      if (!res?.ok || !res.blobUrl) {
        throw new Error(res?.error || "Offscreen Blob URL creation failed");
      }
      blobUrl = res.blobUrl;
      const downloadId = await chrome.downloads.download({
        url: blobUrl,
        filename,
        saveAs
      });
      await chrome.storage.session.set({ [`${BLOB_KEY_PREFIX}${downloadId}`]: blobUrl });

      // Guard against tiny local Blob downloads finishing before storage.session.set resolves
      try {
        const [item] = await chrome.downloads.search({ id: downloadId });
        if (item && (item.state === "complete" || item.state === "interrupted")) {
          await revokeBlobDownload(downloadId);
        }
      } catch (_) {}

      return downloadId;
    } catch (_) {
      await blobStore.deleteBlob(key).catch(() => {});
      if (blobUrl) {
        chrome.runtime.sendMessage({
          target: "offscreen",
          type: "REVOKE_BLOB_URL",
          blobUrl
        }).catch(() => {});
      }
    }
  }

  const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
  return await chrome.downloads.download({
    url: dataUrl,
    filename,
    saveAs
  });
}

async function fetchImageBytes(url, convertFormat, { forceConvert = false } = {}) {
  let response = await fetch(url);
  if (!response.ok && (response.status === 401 || response.status === 403)) {
    response = await fetch(url, { credentials: "include" });
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  const rawBytes = new Uint8Array(await blob.arrayBuffer());
  const rawMime = blob.type && blob.type !== "application/octet-stream" ? blob.type.toLowerCase() : "";
  const detectedMime = detectMimeFromBytes(rawBytes) || rawMime;

  if (convertFormat !== "original") {
    const targetMime = convertFormat === "png" ? "image/png" : "image/jpeg";
    const targetExt = convertFormat === "png" ? "png" : "jpg";
    const shouldConvert = forceConvert
      ? detectedMime !== targetMime
      : isConvertibleModernFormat(detectedMime);

    if (shouldConvert) {
      const sourceBlob =
        detectedMime && blob.type !== detectedMime
          ? new Blob([rawBytes], { type: detectedMime })
          : blob;
      const bitmap = await createImageBitmap(sourceBlob);
      try {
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
      } finally {
        bitmap.close();
      }
    }
  }

  return {
    bytes: rawBytes,
    mime: detectedMime || "application/octet-stream",
    ext: mimeToExt(detectedMime),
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
      const fetched = await fetchImageBytes(urlsToTry[i], "png", { forceConvert: true });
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
  let directUrl = url;
  let directIsUpgraded = isUpgraded;
  let directUpgradedLabel = upgradedLabel;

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
          const downloadId = await downloadBytesAsFile({
            bytes: fetched.bytes,
            mime: fetched.mime,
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
        // Fetch succeeded and no conversion is needed (e.g. already PNG/JPG/GIF)
        directUrl = candidateUrl;
        directIsUpgraded = i === 0 && isUpgraded;
        directUpgradedLabel = i === 0 ? upgradedLabel : null;
        break;
      } catch (_) {}
    }
  }

  const filename = buildCleanFilename(directUrl, pageUrl, "", width, height, settings);
  const downloadId = await chrome.downloads.download({
    url: directUrl,
    filename,
    saveAs: settings.askWhereToSave
  });

  if (directIsUpgraded) {
    const fallbackFilename = buildCleanFilename(originalUrl, pageUrl, "", width, height, settings);
    await chrome.storage.session.set({
      [`${FALLBACK_KEY_PREFIX}${downloadId}`]: {
        originalUrl,
        filename: fallbackFilename,
        saveAs: settings.askWhereToSave
      }
    });
  }

  return {
    ok: true,
    downloadId,
    converted: false,
    upgraded: directIsUpgraded,
    upgradedLabel: directUpgradedLabel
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
      zipEntries.push({ name, data: fetched.bytes, mime: fetched.mime });
    } else {
      corsFallbacks.push(item);
    }
  }

  let zippedCount = 0;
  let fallbackCount = 0;

  if (zipEntries.length >= 2) {
    const zipBytes = buildZipUint8Array(zipEntries);
    let host = "images";
    try {
      host = new URL(pageUrl || items[0].url)
        .hostname.replace(/^www\./, "")
        .replace(/[^a-z0-9.-]/gi, "_");
    } catch (_) {}
    const stamp = Date.now().toString().slice(-5);
    const zipBase = `${host}_batch_${zipEntries.length}_images_${stamp}.zip`;
    const zipFilename = settings.useSubfolder ? `CleanImageSaver/${zipBase}` : zipBase;

    await downloadBytesAsFile({
      bytes: zipBytes,
      mime: "application/zip",
      filename: zipFilename,
      saveAs: settings.askWhereToSave
    });
    zippedCount = zipEntries.length;
  } else if (zipEntries.length === 1) {
    const only = zipEntries[0];
    const ext = only.name.split(".").pop()?.toLowerCase() || "png";
    const fallbackMime = ext === "jpg" ? "image/jpeg" : ext === "svg" ? "image/svg+xml" : `image/${ext}`;
    const mime = only.mime && only.mime !== "application/octet-stream" ? only.mime : fallbackMime;
    const outName = settings.useSubfolder ? `CleanImageSaver/${only.name}` : only.name;
    await downloadBytesAsFile({
      bytes: only.data,
      mime,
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
