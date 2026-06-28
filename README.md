# Trello Card Exporter

A Chrome (Manifest V3) extension that exports the cards of a Trello board — including comments and checklists — to **TXT** and **CSV** files, straight from your browser. Optionally downloads image attachments and bundles everything into a ZIP.

## Features

- Export every card on the active board to **TXT** (human-readable) and **CSV** (spreadsheet-friendly).
- **Include checklists** — export each card's checklist items.
- **Include archived** — optionally include cards that are currently archived.
- **Download images** — fetch image attachments and compress them into a ZIP (powered by [JSZip](https://stuk.github.io/jszip/)).
- Live progress bar with card and comment counters.
- Clean, modern popup UI.

## Installation (Load unpacked)

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome (or any Chromium-based browser).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the project folder.
5. Open a Trello board (`https://trello.com/b/...`), click the extension icon, and hit **Export**.

## Usage

The extension only activates on Trello board pages (`trello.com/b/...`). If the content script isn't loaded yet on an already-open tab, the popup injects it on demand. Choose your export options, click **Export Board (TXT + CSV)**, and the files download automatically.

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | Extension manifest (MV3) |
| `content.js` | Reads board data and builds the export files |
| `popup.html` / `popup.css` / `popup.js` | Popup UI and logic |
| `jszip.min.js` | Bundled JSZip library for ZIP generation |
| `icon16.png` / `icon48.png` / `icon128.png` | Extension icons |

## Permissions

- `activeTab` / `scripting` — to read the current Trello board and inject the exporter when needed.
- Host match `https://trello.com/b/*` — the extension runs only on Trello board pages.

## Third-party

- [JSZip](https://github.com/Stuk/jszip) — MIT licensed, bundled as `jszip.min.js`.

## License

[MIT](LICENSE)
