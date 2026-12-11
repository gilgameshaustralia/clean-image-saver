# Clean Image Saver (Manifest V3)

A lightweight, privacy-first Chrome extension that pierces page overlays and Shadow DOMs to save full-resolution images, upgrades resized CDN URLs, resolves original images on Google Images, and optionally converts WebP/AVIF to PNG or JPG locally in your browser.

If you're worried about exactly what you'll be letting access your chrome permissions when you're grabbing a simple image downloader extension from the web store (very relatable), then fear not. This tool entirely exists out of my own annoyance for such concepts, and thus will not blow up your computer.

## What's New in v0.2.0
- **Shadow DOM piercing:** Recursively inspects open Shadow DOM trees (such as Reddit and modern web-component sites).
- **Automatic CDN URL upgrader:** Upgrades downscaled image URLs on X/Twitter (`name=orig`), Pinterest (`/originals/`), Shopify, WordPress, and Fandom/Wikia—with automatic fallback to the original URL if an upgraded asset fails.
- **Shift+Click multi-pick mode:** Hold `Shift` while clicking to keep the picker active and save multiple images in a row (press `Esc` when done).

## Privacy Guarantees
- **No `<all_urls>` host permissions** — runs strictly on demand via `activeTab` when you click the toolbar button, press `Alt+Shift+S`, or use the right-click context menu.
- **100% local processing** — no analytics, no telemetry, no remote servers.

## Load Locally in Chrome
1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this folder.
4. Click the extension icon or press `Alt+Shift+S` on any webpage to pick and save full-resolution images.
