# Feason Chrome extension

Source for **Feason — Study & Share**, a dependency-free Manifest V3 notebook for Scripture, verse and sermon notes, topical Rooms, Ponder, offline chapters, study-sheet export and intentional Gleams beside any page.

## Source of truth

This repository is the source of truth for the Feason Chrome extension. Extension changes land here only. The copy in [Feason-com/feason](https://github.com/Feason-com/feason) (`chrome-extension/` and `scripts/package-chrome-extension.mjs`) is a mirror. Pushing `extension/` or `scripts/package-chrome-extension.mjs` to `main` runs `.github/workflows/sync-feason-extension.yml`, which copies those paths into the mirror and opens or updates a pull request. That workflow authenticates with the `FEASON_SYNC_TOKEN` Actions secret.

## Privacy boundary

This repository contains only the browser client. It does not contain Feason's server implementation, production credentials, user data, database schema, moderation system, or operational configuration.

The key in `extension/manifest.json` is Chrome's public extension identity key. It fixes the development extension ID and cannot sign packages, authenticate to Feason, or access private data. Runtime authentication tokens are issued by `https://www.feason.com`, stored in Chrome extension-local storage, and removed on sign-out or an unauthorized response.

Automatically attached Gleam links show the public destination before posting. The extension removes query strings and fragments from those links, keeping only the video ID on standard YouTube watch URLs. This does not rewrite text you type or paste.

## Develop

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select the `extension/` directory.

Use Node 24 or later. Run the synthetic unit, worker and release-package tests with:

```sh
npm ci
npm test
```

Package the self-contained extension with:

```sh
npm run extension:package -- /tmp/feason-extension-2.0.0.zip
```

An explicit reviewed-main workflow dispatch submits a release to the Chrome Web Store; see `docs/chrome-web-store-release.md`. An optional isolated Chrome for Testing acceptance is described in the extension README. Version history is in `CHANGELOG.md`. Fonts and their licenses are bundled locally. See `extension/README.md` for installation, packaging, and Chrome Web Store notes.

## Security

Do not place Feason credentials, reviewer accounts, production responses, or user content in issues or fixtures. See `SECURITY.md` for private reporting.

## Trademark

The source code is MIT licensed. The Feason name and logos identify the official Feason service and are not licensed for confusing or misleading use. See `TRADEMARKS.md`.
