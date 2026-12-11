# Clean Image Saver (Manifest V3)

A lightweight, privacy-first Chrome extension that pierces page overlays and Shadow DOMs to save full-resolution images, upgrades resized CDN URLs, resolves original images on Google Images, copies full-res PNGs to your clipboard, and bundles multi-pick batches into a single local ZIP.

If you're worried about exactly what you'll be letting access your chrome permissions when you're grabbing a simple image downloader extension from the web store (very relatable), then fear not. This tool entirely exists out of my own annoyance for such concepts, and thus will not blow up your computer.

<img width="440" height="280" alt="promo_tile_440x280" src="https://github.com/user-attachments/assets/14b7fbcd-1d9d-4c41-9b1d-d99564d51e0d" />

## What's New in v0.3.0
- **Cursor-following HUD pill:** Live resolution, format (`JPG`, `PNG`, `WEBP`, etc.), and CDN upgrade badge right next to your cursor.
- **Modifier actions in Picker Mode:**
  - `Click` — Save full-resolution image
  - `Alt+Click` — Copy full-resolution PNG directly to clipboard
  - `Shift+Click` — Queue multiple images (`Enter` or HUD button to save as one local ZIP)
  - `Ctrl+Click` / `Cmd+Click` — Open full-resolution image in a background tab
- **New popup switches:** Save into `CleanImageSaver/` subfolder, Always ask where to save (`saveAs`), Include dimensions in filename, and one-click shortcut customization (`chrome://extensions/shortcuts`).

## Privacy Guarantees
- **Zero broad host permissions by default** — runs strictly on demand via `activeTab`.
- **Opt-in only** — `<all_urls>` is declared under `optional_host_permissions` and only requested if you enable the CORS-free toggle in the popup.
- **100% local processing** — no analytics, no telemetry, no remote servers.



