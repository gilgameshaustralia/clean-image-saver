# Clean Image Saver (Manifest V3)

A lightweight, privacy-first Chrome extension that pierces page overlays and Shadow DOMs to save full-resolution images, upgrades resized CDN URLs, resolves original images on Google Images, bundles multi-pick batches into a single local ZIP, and optionally converts WebP/AVIF to PNG or JPG locally in your browser.

## What's New in v0.2.2
- **Opt-in CORS-free ZIP & Conversion toggle (`optional_host_permissions`):** Keeps zero broad host permissions by default on install. Users who want 100%-in-ZIP multi-pick batches and guaranteed WebP/AVIF conversion on CORS-restricted hosts can enable (and revoke anytime) the local toggle in the popup.

## Privacy Guarantees
- **Zero broad host permissions by default** — runs strictly on demand via `activeTab`.
- **Opt-in only** — `<all_urls>` is declared under `optional_host_permissions` and only requested if you flip the toggle in the popup.
- **100% local processing** — no analytics, no telemetry, no remote servers.
