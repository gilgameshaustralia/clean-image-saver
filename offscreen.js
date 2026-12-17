// Clean Image Saver — Offscreen Blob URL Helper
// Creates and revokes local object URLs for large ZIPs and converted image downloads.

const blobStore = globalThis.__cleanImageSaverBlobStore;
const activeUrls = new Set();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen") return;

  if (message.type === "CREATE_BLOB_URL" && message.key) {
    blobStore
      .takeBlob(message.key)
      .then((blob) => {
        if (!blob) {
          sendResponse({ ok: false, error: "Blob not found in handoff store" });
          return;
        }
        const blobUrl = URL.createObjectURL(blob);
        activeUrls.add(blobUrl);
        sendResponse({ ok: true, blobUrl });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: err?.message || "Failed to create Blob URL" });
      });
    return true;
  }

  if (message.type === "REVOKE_BLOB_URL" && message.blobUrl) {
    try {
      URL.revokeObjectURL(message.blobUrl);
    } catch (_) {}
    activeUrls.delete(message.blobUrl);
    sendResponse({ ok: true, remaining: activeUrls.size });
    return false;
  }
});
