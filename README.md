# Clean Image Saver (Manifest V3)

A lightweight, privacy-first Chrome extension that pierces page overlays and Shadow DOMs to save full-resolution images, upgrades resized CDN URLs, resolves original images on Google Images, and optionally converts WebP/AVIF to PNG or JPG locally in your browser.

## What's New in v0.2.1
- **Queued Shift+Click multi-pick + local ZIP download:** `Shift+Click` queues images with numbered green outlines (`#1`, `#2`, `#3`) without interrupting you with Save dialogs. Press `Enter` or click **Save N as ZIP** in the top HUD bar to download the entire batch as a single `.zip` (with automatic direct-download fallback for CORS-restricted hosts).
- **Pointer/mouse capture blocking:** Prevents Shift+Click from triggering page text selection or opening links underneath the picker.
- **Shadow DOM piercing & CDN URL upgrader:** Pierces open Shadow DOMs (Reddit, web components) and upgrades resized URLs on X/Twitter, Pinterest, Shopify, WordPress, and Fandom/Wikia with 404 fallback.

## Privacy Guarantees
- **No `<all_urls>` host permissions** — runs strictly on demand via `activeTab`.
- **100% local processing** — no analytics, no telemetry, no remote servers.
