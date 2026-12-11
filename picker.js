// Clean Image Saver — On-Demand Overlay-Piercing Picker
// Runs only when explicitly triggered by the user; removes all DOM/listeners on finish.

(() => {
  if (window.__cleanImageSaverActive) return;
  window.__cleanImageSaverActive = true;

  const IS_GOOGLE_IMAGES = /^https?:\/\/(www\.)?google\.[^/]+\/search/i.test(location.href);

  // Create lightweight UI highlight box & HUD badge
  const highlight = document.createElement("div");
  Object.assign(highlight.style, {
    position: "fixed",
    zIndex: "2147483646",
    pointerEvents: "none",
    border: "2px solid #6366f1",
    backgroundColor: "rgba(99, 102, 241, 0.14)",
    borderRadius: "4px",
    transition: "all 60ms ease-out",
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
    border: "1px solid rgba(129, 140, 248, 0.45)"
  });
  badge.textContent = "Clean Image Saver: Hover an image & click to save • Esc to cancel";

  document.documentElement.appendChild(highlight);
  document.documentElement.appendChild(badge);
  const prevCursor = document.documentElement.style.cursor;
  document.documentElement.style.cursor = "crosshair";

  let currentCandidate = null;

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
    // 1. Check if the element is inside or near an anchor carrying Google's imgurl= parameter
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

    // 2. If user hovered the side preview panel, scan nearby <img> nodes for the loaded full-res image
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

  function inspectElement(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 24) return null;

    // Direct <img>
    if (el.tagName === "IMG") {
      let url = parseHighestSrcset(el.getAttribute("srcset")) || el.currentSrc || el.src;
      if (IS_GOOGLE_IMAGES && isLowResGoogleThumb(url)) {
        const resolved = resolveGoogleFullRes(el);
        if (resolved) url = resolved;
      }
      if (!url || url.startsWith("data:image/gif")) return null;
      return {
        el,
        rect,
        url,
        width: el.naturalWidth || Math.round(rect.width),
        height: el.naturalHeight || Math.round(rect.height),
        isThumbFallback: IS_GOOGLE_IMAGES && isLowResGoogleThumb(url)
      };
    }

    // <picture> wrapper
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
      if (url) {
        return {
          el,
          rect,
          url,
          width: img?.naturalWidth || Math.round(rect.width),
          height: img?.naturalHeight || Math.round(rect.height),
          isThumbFallback: false
        };
      }
    }

    // <video poster="...">
    if (el.tagName === "VIDEO" && el.poster) {
      return {
        el,
        rect,
        url: el.poster,
        width: el.videoWidth || Math.round(rect.width),
        height: el.videoHeight || Math.round(rect.height),
        isThumbFallback: false
      };
    }

    // CSS background-image
    const bgUrl = extractCssBackgroundUrl(el);
    if (bgUrl) {
      return {
        el,
        rect,
        url: bgUrl,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        isThumbFallback: false
      };
    }

    return null;
  }

  function findBestImageAtPoint(x, y) {
    // elementsFromPoint pierces transparent <div> shields (Instagram, e-commerce zoom layers, etc.)
    const stack = document.elementsFromPoint(x, y);
    const seen = new Set();
    const candidates = [];

    for (const el of stack) {
      if (el === highlight || el === badge || seen.has(el)) continue;
      seen.add(el);

      const direct = inspectElement(el);
      if (direct) candidates.push(direct);

      // Also check immediate child <img> inside a sibling/parent overlay container
      if (el.children.length > 0 && el.children.length <= 6) {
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

    // Prefer non-thumbnail, highest-resolution image
    candidates.sort((a, b) => {
      if (a.isThumbFallback !== b.isThumbFallback) return a.isThumbFallback ? 1 : -1;
      return b.width * b.height - a.width * a.height;
    });

    return candidates[0];
  }

  function showToast(text, duration = 2200) {
    const toast = document.createElement("div");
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

  function onMouseMove(e) {
    const candidate = findBestImageAtPoint(e.clientX, e.clientY);
    currentCandidate = candidate;

    if (!candidate) {
      highlight.style.display = "none";
      badge.textContent = "Clean Image Saver: No image under cursor • Esc to cancel";
      return;
    }

    const r = candidate.rect;
    highlight.style.display = "block";
    highlight.style.left = `${r.left}px`;
    highlight.style.top = `${r.top}px`;
    highlight.style.width = `${r.width}px`;
    highlight.style.height = `${r.height}px`;

    const note = candidate.isThumbFallback
      ? " (Thumbnail — open Google preview panel for full-res)"
      : "";
    badge.textContent = `Click to save (${candidate.width}×${candidate.height})${note} • Esc to cancel`;
  }

  function onClick(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const target = currentCandidate || findBestImageAtPoint(e.clientX, e.clientY);
    cleanup();

    if (!target) {
      showToast("No image found at that spot.");
      return;
    }

    chrome.runtime.sendMessage(
      {
        type: "DOWNLOAD_IMAGE",
        url: target.url,
        width: target.width,
        height: target.height
      },
      (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          showToast("Download failed — site may restrict direct access.");
        } else {
          showToast(
            res.converted
              ? "Saved full-res image (converted locally)!"
              : "Saved full-res image!"
          );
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
