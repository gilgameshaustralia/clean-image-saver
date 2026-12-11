// Clean Image Saver v0.2.0 — On-Demand Overlay & Shadow DOM Piercing Picker
// Runs only when explicitly triggered by the user; removes all DOM/listeners on finish.

(() => {
  if (window.__cleanImageSaverActive) return;
  window.__cleanImageSaverActive = true;

  const IS_GOOGLE_IMAGES = /^https?:\/\/(www\.)?google\.[^/]+\/search/i.test(location.href);

  // Create highlight box & top HUD badge
  const highlight = document.createElement("div");
  Object.assign(highlight.style, {
    position: "fixed",
    zIndex: "2147483646",
    pointerEvents: "none",
    border: "2px solid #6366f1",
    backgroundColor: "rgba(99, 102, 241, 0.14)",
    borderRadius: "4px",
    transition: "border-color 120ms ease, background-color 120ms ease, left 50ms ease-out, top 50ms ease-out, width 50ms ease-out, height 50ms ease-out",
    display: "none",
    boxSizing: "border-box"
  });

  const badge = document.createElement("div");
  Object.assign(badge.style, {
    position: "fixed",
    zIndex: "2147483647",
    pointerEvents: "none",
    top: "12px",
    left: "50%",
    transform: "translateX(-50%)",
    padding: "8px 14px",
    borderRadius: "999px",
    background: "#0f172a",
    color: "#f8fafc",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "13px",
    fontWeight: "500",
    boxShadow: "0 6px 24px rgba(0,0,0,0.35)",
    border: "1px solid rgba(129, 140, 248, 0.45)",
    whiteSpace: "nowrap",
    maxWidth: "92vw",
    overflow: "hidden",
    textOverflow: "ellipsis"
  });
  badge.textContent = "Clean Image Saver: Click to save • Shift+Click for multi-pick • Esc to cancel";

  document.documentElement.appendChild(highlight);
  document.documentElement.appendChild(badge);
  const prevCursor = document.documentElement.style.cursor;
  document.documentElement.style.cursor = "crosshair";

  let currentCandidate = null;
  let savedCount = 0;

  /**
   * Recursively pierces open Shadow DOM trees (e.g. Reddit shreddit, web components)
   * while collecting the full z-index element stack at (x, y).
   */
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
      if (el === highlight || el === badge) continue;
      out.push(el);
      if (el.shadowRoot && !visitedRoots.has(el.shadowRoot)) {
        getDeepElementsFromPoint(el.shadowRoot, x, y, visitedRoots, out);
      }
    }
    return out;
  }

  /**
   * Pure-JS CDN URL upgrader (X/Twitter, Pinterest, Shopify, WordPress, Wikia).
   * Returns { url, label } where label is null if no upgrade rule matched.
   */
  function upgradeImageUrl(rawUrl) {
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      return { url: rawUrl, label: null };
    }

    try {
      const u = new URL(rawUrl);
      const host = u.hostname.toLowerCase();

      // 1. X / Twitter
      if (host === "pbs.twimg.com" && u.pathname.startsWith("/media/")) {
        if (u.searchParams.get("name") !== "orig") {
          u.searchParams.set("name", "orig");
          return { url: u.toString(), label: "X/Twitter orig" };
        }
        return { url: rawUrl, label: null };
      }

      // 2. Pinterest
      if (host === "i.pinimg.com") {
        const nextPath = u.pathname.replace(/^\/(\d+x\d*|\d+x|originals)\//i, "/originals/");
        if (nextPath !== u.pathname) {
          u.pathname = nextPath;
          return { url: u.toString(), label: "Pinterest orig" };
        }
        return { url: rawUrl, label: null };
      }

      // 3. Shopify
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

      // 4. WordPress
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

      // 5. Fandom / Wikia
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

      // Check immediate children inside small wrapper containers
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

  function flashSavedHighlight() {
    highlight.style.borderColor = "#22c55e";
    highlight.style.backgroundColor = "rgba(34, 197, 94, 0.22)";
    setTimeout(() => {
      highlight.style.borderColor = "#6366f1";
      highlight.style.backgroundColor = "rgba(99, 102, 241, 0.14)";
    }, 260);
  }

  function showToast(text, duration = 2200) {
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
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    highlight.remove();
    badge.remove();
    document.documentElement.style.cursor = prevCursor;
  }

  function updateBadgeText(candidate) {
    const countPrefix = savedCount > 0 ? `[Saved: ${savedCount}] ` : "";
    if (!candidate) {
      badge.textContent = `${countPrefix}No image under cursor • Shift+Click multi-pick • Esc to finish`;
      return;
    }

    const upgradeTag = candidate.upgradedLabel ? ` • ↑ ${candidate.upgradedLabel}` : "";
    const thumbNote = candidate.isThumbFallback
      ? " • Open Google preview for full-res"
      : "";
    badge.textContent = `${countPrefix}${candidate.width}×${candidate.height}${upgradeTag}${thumbNote} • Click save / Shift+Click multi • Esc`;
  }

  function onMouseMove(e) {
    const candidate = findBestImageAtPoint(e.clientX, e.clientY);
    currentCandidate = candidate;
    updateBadgeText(candidate);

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
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const isMultiPick = e.shiftKey;
    const target = currentCandidate || findBestImageAtPoint(e.clientX, e.clientY);

    if (!isMultiPick) {
      cleanup();
    }

    if (!target) {
      showToast("No image found at that spot.");
      return;
    }

    if (isMultiPick) {
      flashSavedHighlight();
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

        savedCount += 1;
        const tag = res.upgraded && res.upgradedLabel ? ` (${res.upgradedLabel})` : "";
        const conv = res.converted ? " • converted" : "";

        if (isMultiPick) {
          updateBadgeText(currentCandidate);
          showToast(`Saved #${savedCount}${tag}${conv} — keep Shift+Clicking or press Esc`);
        } else {
          showToast(`Saved full-res image${tag}${conv}!`);
        }
      }
    );
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      cleanup();
    }
  }

  document.addEventListener("mousemove", onMouseMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
})();
