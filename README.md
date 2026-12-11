# Clean Image Saver (Manifest V3)

A lightweight, privacy-first Chrome extension that pierces page overlays to save full-resolution images, resolves original images on Google Images, and optionally converts WebP/AVIF to PNG or JPG locally in your browser.

If you're worried about exactly what you'll be letting access your chrome permissions when you're grabbing
a simple image downloader extension from the web store (very relatable), then fear not. This tool entirely exists out 
of my own annoyance for such concepts, and thus will not blow up your computer.

## Privacy Guarantees
- **No `<all_urls>` host permissions** — runs strictly on demand via `activeTab` when you click the toolbar button, press `Alt+Shift+S`, or use the right-click context menu.
- **100% local processing** — no analytics, no telemetry, no remote servers.

## Load Locally in Chrome
1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this folder.
4. Click the extension icon or press `Alt+Shift+S` on any webpage to pick and save a full-resolution image.

## Notes on Usage
Please only download images you have permission to save and respect applicable copyright laws and website terms of service.
There's no guarantee this'll work on every site.
