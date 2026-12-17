# Privacy Policy — Clean Image Saver

**Effective Date:** 12/11/2026

Clean Image Saver is designed to work entirely locally in your browser.

## Data Collection
this app will not collect, store, transmit, or sell any personal data, browsing history, image URLs, or usage analytics.
i too am sick of downloading garbage and this was half of the driving force behind this extension's creation.

## How Permissions Are Used
- `activeTab` & `scripting`: Used solely to inspect the active webpage for image elements when you explicitly click the extension icon, use the context menu, or press the keyboard shortcut.
- `contextMenus`: Adds the "Save Full-Res Image" option to Chrome's right-click menu.
- `downloads`: Saves the selected image or local ZIP archive to your Downloads folder.
- `storage`: Stores your local preferences (output format, `CleanImageSaver/` subfolder toggle, save-as prompt, and filename dimensions) on your device, along with temporary session state for in-progress downloads.
- `offscreen`: Opens a brief, local offscreen helper strictly to create and revoke temporary `blob:` URLs when saving multi-image ZIP batches or locally converted images, avoiding browser `data:` URL size limits.
- Optional `<all_urls>` host permission (`optional_host_permissions`): **Disabled by default.** Only requested if you explicitly enable the "CORS-free ZIP & Conversion" switch in the popup. When enabled, it is used exclusively to fetch images locally from strict hosts for 100%-in-ZIP batches, Copy PNG to clipboard, and WebP/AVIF conversion. You can revoke it at any time with the same switch.

## Contact
https://github.com/gilgameshaustralia/clean-image-saver/issues
