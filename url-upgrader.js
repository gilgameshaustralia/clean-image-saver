// Clean Image Saver — Shared CDN URL Upgrader
// Loaded by background.js (via importScripts) and injected before picker.js.

(() => {
  if (typeof globalThis.__cleanImageSaverUpgradeUrl === "function") return;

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
          return { url: u.toString(), label: "WordPress full-res" };
        }
        return { url: rawUrl, label: null };
      }

      if (
        host === "static.wikia.nocookie.net" &&
        /\/revision\/latest\/scale-to-width-down\//i.test(u.pathname)
      ) {
        u.pathname = u.pathname.replace(/\/revision\/latest\/.*$/i, "/revision/latest");
        return { url: u.toString(), label: "Wikia full-res" };
      }
    } catch (_) {}

    return { url: rawUrl, label: null };
  }

  globalThis.__cleanImageSaverUpgradeUrl = upgradeImageUrl;
})();
