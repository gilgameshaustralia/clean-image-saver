// Clean Image Saver v0.2.2 — On-Demand Overlay & Shadow DOM Piercing Picker
// Runs only when explicitly triggered by the user; removes all DOM/listeners on finish.

(() => {
  if (window.__cleanImageSaverActive) return;
  window.__cleanImageSaverActive = true;

  const IS_GOOGLE_IMAGES = /^https?:\/\/(www\.)?google\.[^/]+\/search/i.test(location.href);

  // Hover highlight box
  const highlight = document.createElement("div");
  Object.assign(highlight.style, {
    position: "fixed",
    zIndex: "2147483645",
    pointerEvents: "none",
    border: "2px solid #6366f1",
    backgroundColor: "rgba(99, 102, 241, 0.14)",
    borderRadius: "4px",
    transition: "left 45ms ease-out, top 45ms ease-out, width 45ms ease-out, height 45ms ease-out",
    display: "none",
    boxSizing: "border-box"
  });

  // Top HUD bar (interactive buttons when items are queued)
  const hud = document.createElement("div");
  Object.assign(hud.style, {
    position: "fixed",
    zIndex: "2147483647",
    top: "12px",
    left: "50%",
    transform: "translateX(-50%)",
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "8px 14px",
    borderRadius: "999px",
    background: "#0f172a",
    color: "#f8fafc",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "13px",
    fontWeight: "500",
    boxShadow: "0 6px 24px rgba(0,0,0,0.4)",
    border: "1px solid rgba(129, 140, 248, 0.45)",
    whiteSpace: "nowrap",
    maxWidth: "94vw",
    pointerEvents: "auto"
  });

  const hudText = document.createElement("span");
  hudText.style.overflow = "hidden";
  hudText.style.textOverflow = "ellipsis";
  hudText.textContent = "Clean Image Saver: Click to save • Shift+Click to queue • Esc to cancel";

  const saveBatchBtn = document.createElement("button");
  Object.assign(saveBatchBtn.style, {
    display: "none",
    padding: "4px 10px",
    borderRadius: "999px",
    border: "none",
    background: "#22c55e",
    color: "#052e16",
    fontWeight: "700",
    fontSize: "12px",
    cursor: "pointer"
  });

  const clearBtn = document.createElement("button");
  Object.assign(clearBtn.style, {
    display: "none",
    padding: "4px 8px",
    borderRadius: "999px",
    border: "1px solid #475569",
    background: "transparent",
    color: "#cbd5e1",
    fontWeight: "500",
    fontSize: "12px",
    cursor: "pointer"
  });
  clearBtn.textContent = "Clear";

  hud.appendChild(hudText);
  hud.appendChild(saveBatchBtn);
  hud.appendChild(clearBtn);

  document.documentElement.appendChild(highlight);
  document.documentElement.appendChild(hud);
  const prevCursor = document.documentElement.style.cursor;
  document.documentElement.style.cursor = "crosshair";

  let currentCandidate = null;
  const queue = []; // [{ url, originalUrl, upgradedLabel, width, height, el, markerEl, badgeEl }]

  function isOwnUi(node) {
    return node === highlight || node === hud || hud.contains(node) || queue.some((q) => q.markerEl === node || q.markerEl.contains(node));
  }

  function getDeepElementsFromPoint(root, x, y, visitedRoots = new Set(), out = []) {
    if (!root || visitedRoots.has(root) || typeof root.elementsFromPoint !== "function") {
      return out;
    }
    visitedRoots.add(root);

    let stack = [];
    try {
      stack = root.elementsFromPoint(x, y);
    } catch (_) {
      return out;
    }

    for (const el of stack) {
      if (isOwnUi(el)) continue;
      out.push(el);
      if (el.shadowRoot && !visitedRoots.has(el.shadowRoot)) {
        getDeepElementsFromPoint(el.shadowRoot, x, y, visitedRoots, out);
      }
    }
    return out;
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
          return { url: u.toString(), label: "Pinterest orig" };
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
          return { url: u.toString(), label: "WP full-res" };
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

  function parseHighestSrcset(srcset) {
    if (!srcset) return null;
    const candidates = srcset
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const tokens = part.split(/\s+/);
        const url = tokens[0];
        const descriptor = tokens[1] || "1x";
        let weight = 1;
        if (descriptor.endsWith("w")) {
          weight = parseInt(descriptor, 10) || 1;
        } else if (descriptor.endsWith("x")) {
          weight = (parseFloat(descriptor) || 1) * 1000;
        }
        return { url, weight };
      })
      .sort((a, b) => b.weight - a.weight);

    return candidates[0]?.url || null;
  }

  function extractCssBackgroundUrl(el) {
    const bg = getComputedStyle(el).backgroundImage;
    if (!bg || bg === "none") return null;
    const match = bg.match(/url\(["']?([^"')]+)["']?\)/i);
    if (!match) return null;
    const url = match[1];
    if (url.startsWith("data:image/svg")) return null;
    return url;
  }

  function isLowResGoogleThumb(url) {
    return (
      !url ||
      url.startsWith("data:") ||
      /encrypted-tbn\d*\.gstatic\.com/i.test(url) ||
      /gstatic\.com\/images\?q=tbn/i.test(url)
    );
  }

  function resolveGoogleFullRes(el) {
    const anchor = el.closest("a[href]");
    if (anchor?.href) {
      try {
        const u = new URL(anchor.href);
        const imgurl = u.searchParams.get("imgurl");
        if (imgurl && /^https?:\/\//i.test(imgurl)) {
          return imgurl;
        }
      } catch (_) {}
    }

    const panel = el.closest("[role='dialog'], [data-hveid], c-wiz") || el.parentElement;
    if (panel) {
      const imgs = Array.from(panel.querySelectorAll("img"))
        .map((img) => ({
          url: img.currentSrc || img.src || "",
          area: (img.naturalWidth || 0) * (img.naturalHeight || 0)
        }))
        .filter((item) => /^https?:\/\//i.test(item.url) && !isLowResGoogleThumb(item.url))
        .sort((a, b) => b.area - a.area);
      if (imgs[0]?.url) return imgs[0].url;
    }

    return null;
  }

  function buildCandidate(el, rect, rawUrl, width, height, isThumbFallback = false) {
    if (!rawUrl || rawUrl.startsWith("data:image/gif")) return null;
    const upgraded = upgradeImageUrl(rawUrl);
    return {
      el,
      rect,
      url: upgraded.url,
      originalUrl: rawUrl,
      upgradedLabel: upgraded.label,
      width,
      height,
      isThumbFallback
    };
  }

  function inspectElement(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 24) return null;

    if (el.tagName === "IMG") {
      let url = parseHighestSrcset(el.getAttribute("srcset")) || el.currentSrc || el.src;
      if (IS_GOOGLE_IMAGES && isLowResGoogleThumb(url)) {
        const resolved = resolveGoogleFullRes(el);
        if (resolved) url = resolved;
      }
      return buildCandidate(
        el,
        rect,
        url,
        el.naturalWidth || Math.round(rect.width),
        el.naturalHeight || Math.round(rect.height),
        IS_GOOGLE_IMAGES && isLowResGoogleThumb(url)
      );
    }

    if (el.tagName === "PICTURE") {
      const sources = Array.from(el.querySelectorAll("source[srcset]"));
      let bestUrl = null;
      for (const s of sources) {
        const candidate = parseHighestSrcset(s.getAttribute("srcset"));
        if (candidate) {
          bestUrl = candidate;
          break;
        }
      }
      const img = el.querySelector("img");
      const url = bestUrl || img?.currentSrc || img?.src;
      return buildCandidate(
        el,
        rect,
        url,
        img?.naturalWidth || Math.round(rect.width),
        img?.naturalHeight || Math.round(rect.height),
        false
      );
    }

    if (el.tagName === "VIDEO" && el.poster) {
      return buildCandidate(
        el,
        rect,
        el.poster,
        el.videoWidth || Math.round(rect.width),
        el.videoHeight || Math.round(rect.height),
        false
      );
    }

    const bgUrl = extractCssBackgroundUrl(el);
    if (bgUrl) {
      return buildCandidate(
        el,
        rect,
        bgUrl,
        Math.round(rect.width),
        Math.round(rect.height),
        false
      );
    }

    return null;
  }

  function findBestImageAtPoint(x, y) {
    const stack = getDeepElementsFromPoint(document, x, y);
    const seen = new Set();
    const candidates = [];

    for (const el of stack) {
      if (seen.has(el)) continue;
      seen.add(el);

      const direct = inspectElement(el);
      if (direct) candidates.push(direct);

      if (el.children && el.children.length > 0 && el.children.length <= 6) {
        for (const child of el.children) {
          if (seen.has(child)) continue;
          const r = child.getBoundingClientRect();
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            seen.add(child);
            const childRes = inspectElement(child);
            if (childRes) candidates.push(childRes);
          }
        }
      }
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
      if (a.isThumbFallback !== b.isThumbFallback) return a.isThumbFallback ? 1 : -1;
      if (Boolean(a.upgradedLabel) !== Boolean(b.upgradedLabel)) {
        return a.upgradedLabel ? -1 : 1;
      }
      return b.width * b.height - a.width * a.height;
    });

    return candidates[0];
  }

  function createQueueMarker(target, number) {
    const marker = document.createElement("div");
    const r = target.el.getBoundingClientRect();
    Object.assign(marker.style, {
      position: "fixed",
      zIndex: "2147483644",
      pointerEvents: "none",
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      border: "2px solid #22c55e",
      backgroundColor: "rgba(34, 197, 94, 0.14)",
      borderRadius: "4px",
      boxSizing: "border-box"
    });

    const pill = document.createElement("div");
    Object.assign(pill.style, {
      position: "absolute",
      top: "6px",
      left: "6px",
      padding: "2px 7px",
      borderRadius: "999px",
      background: "#16a34a",
      color: "#ffffff",
      fontFamily: "system-ui, -apple-system, sans-serif",
      fontSize: "12px",
      fontWeight: "700",
      boxShadow: "0 2px 8px rgba(0,0,0,0.35)"
    });
    pill.textContent = `#${number}`;
    marker.appendChild(pill);
    document.documentElement.appendChild(marker);
    return { markerEl: marker, badgeEl: pill };
  }

  function syncQueueMarkers() {
    queue.forEach((item, index) => {
      item.badgeEl.textContent = `#${index + 1}`;
      if (item.el && item.el.isConnected) {
        const r = item.el.getBoundingClientRect();
        item.markerEl.style.left = `${r.left}px`;
        item.markerEl.style.top = `${r.top}px`;
        item.markerEl.style.width = `${r.width}px`;
        item.markerEl.style.height = `${r.height}px`;
        item.markerEl.style.display = r.width > 0 && r.height > 0 ? "block" : "none";
      }
    });
  }

  function toggleQueueItem(target) {
    const existingIdx = queue.findIndex((q) => q.url === target.url);
    if (existingIdx !== -1) {
      const [removed] = queue.splice(existingIdx, 1);
      removed.markerEl.remove();
      syncQueueMarkers();
      updateHud(currentCandidate);
      return;
    }

    const { markerEl, badgeEl } = createQueueMarker(target, queue.length + 1);
    queue.push({
      url: target.url,
      originalUrl: target.originalUrl,
      upgradedLabel: target.upgradedLabel,
      width: target.width,
      height: target.height,
      el: target.el,
      markerEl,
      badgeEl
    });
    updateHud(currentCandidate);
  }

  function clearQueue() {
    while (queue.length > 0) {
      const item = queue.pop();
      item.markerEl.remove();
    }
    updateHud(currentCandidate);
  }

  function showToast(text, duration = 2600) {
    const existing = document.getElementById("__clean-image-saver-toast");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.id = "__clean-image-saver-toast";
    Object.assign(toast.style, {
      position: "fixed",
      zIndex: "2147483647",
      bottom: "20px",
      right: "20px",
      padding: "10px 14px",
      borderRadius: "8px",
      background: "#0f172a",
      color: "#f8fafc",
      fontFamily: "system-ui, -apple-system, sans-serif",
      fontSize: "13px",
      boxShadow: "0 6px 24px rgba(0,0,0,0.35)",
      border: "1px solid rgba(129, 140, 248, 0.45)"
    });
    toast.textContent = text;
    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), duration);
  }

  function cleanup() {
    window.__cleanImageSaverActive = false;
    document.removeEventListener("mousemove", onMouseMove, true);
    document.removeEventListener("pointerdown", blockPointerEvent, true);
    document.removeEventListener("mousedown", blockPointerEvent, true);
    document.removeEventListener("mouseup", blockPointerEvent, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("scroll", syncQueueMarkers, true);
    window.removeEventListener("resize", syncQueueMarkers, true);

    while (queue.length > 0) {
      queue.pop().markerEl.remove();
    }
    highlight.remove();
    hud.remove();
    document.documentElement.style.cursor = prevCursor;
  }

  function updateHud(candidate) {
    if (queue.length > 0) {
      saveBatchBtn.style.display = "inline-block";
      clearBtn.style.display = "inline-block";
      saveBatchBtn.textContent =
        queue.length === 1
          ? "Save 1 Image (Enter)"
          : `Save ${queue.length} as ZIP (Enter)`;
    } else {
      saveBatchBtn.style.display = "none";
      clearBtn.style.display = "none";
    }

    if (!candidate) {
      hudText.textContent =
        queue.length > 0
          ? `Queued: ${queue.length} • Shift+Click more or press Enter`
          : "No image under cursor • Shift+Click to queue • Esc to cancel";
      return;
    }

    const upgradeTag = candidate.upgradedLabel ? ` • ↑ ${candidate.upgradedLabel}` : "";
    const thumbNote = candidate.isThumbFallback ? " • Open Google preview for full-res" : "";
    const queuedPrefix = queue.length > 0 ? `Queued: ${queue.length} • ` : "";
    hudText.textContent = `${queuedPrefix}${candidate.width}×${candidate.height}${upgradeTag}${thumbNote}`;
  }

  function submitBatchDownload() {
    if (queue.length === 0) return;

    const payload = queue.map((q) => ({
      url: q.url,
      originalUrl: q.originalUrl,
      upgradedLabel: q.upgradedLabel,
      width: q.width,
      height: q.height
    }));

    cleanup();
    showToast(
      payload.length === 1
        ? "Saving image..."
        : `Packaging ${payload.length} images into a ZIP...`,
      4000
    );

    chrome.runtime.sendMessage(
      { type: "DOWNLOAD_BATCH", items: payload },
      (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          showToast("Batch download failed — site may restrict access.");
          return;
        }
        if (res.zippedCount > 0 && res.fallbackCount > 0) {
          const tip = res.hasCorsFree
            ? ""
            : " — tip: enable CORS-free mode in popup for 100% ZIP";
          showToast(
            `Saved ${res.zippedCount} in ZIP + ${res.fallbackCount} direct${tip}`,
            3600
          );
        } else if (res.zippedCount > 0) {
          showToast(`Saved ${res.zippedCount} full-res images in 1 ZIP!`);
        } else {
          showToast(`Saved ${res.fallbackCount} full-res image(s)!`);
        }
      }
    );
  }

  saveBatchBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    submitBatchDownload();
  });

  clearBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearQueue();
  });

  function blockPointerEvent(e) {
    if (hud.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function onMouseMove(e) {
    if (hud.contains(e.target)) {
      highlight.style.display = "none";
      return;
    }
    const candidate = findBestImageAtPoint(e.clientX, e.clientY);
    currentCandidate = candidate;
    updateHud(candidate);

    if (!candidate) {
      highlight.style.display = "none";
      return;
    }

    const r = candidate.rect;
    highlight.style.display = "block";
    highlight.style.left = `${r.left}px`;
    highlight.style.top = `${r.top}px`;
    highlight.style.width = `${r.width}px`;
    highlight.style.height = `${r.height}px`;
  }

  function onClick(e) {
    if (hud.contains(e.target)) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const target = currentCandidate || findBestImageAtPoint(e.clientX, e.clientY);

    // Shift+Click: toggle item in visual queue without triggering any download yet
    if (e.shiftKey) {
      if (!target) {
        showToast("No image found at that spot.");
        return;
      }
      toggleQueueItem(target);
      return;
    }

    // Normal click when a queue already exists: include clicked image (if new) and save the batch
    if (queue.length > 0) {
      if (target && !queue.some((q) => q.url === target.url)) {
        toggleQueueItem(target);
      }
      submitBatchDownload();
      return;
    }

    // Normal click with empty queue: instant 1-click single save
    cleanup();
    if (!target) {
      showToast("No image found at that spot.");
      return;
    }

    chrome.runtime.sendMessage(
      {
        type: "DOWNLOAD_IMAGE",
        url: target.url,
        originalUrl: target.originalUrl,
        upgradedLabel: target.upgradedLabel,
        width: target.width,
        height: target.height
      },
      (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          showToast("Download failed — site may restrict direct access.");
          return;
        }
        const tag = res.upgraded && res.upgradedLabel ? ` (${res.upgradedLabel})` : "";
        const conv = res.converted ? " • converted" : "";
        showToast(`Saved full-res image${tag}${conv}!`);
      }
    );
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      cleanup();
    } else if (e.key === "Enter" && queue.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      submitBatchDownload();
    }
  }

  document.addEventListener("mousemove", onMouseMove, true);
  document.addEventListener("pointerdown", blockPointerEvent, true);
  document.addEventListener("mousedown", blockPointerEvent, true);
  document.addEventListener("mouseup", blockPointerEvent, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", syncQueueMarkers, true);
  window.addEventListener("resize", syncQueueMarkers, true);
})();
