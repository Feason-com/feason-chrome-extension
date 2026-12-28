# Feason — Study & Share 2.0

A Manifest V3 notebook in the margin of the web. It uses the same Feason account
and existing services, without a separate account, background page monitoring,
or new permissions.

- **Write:** click Feason (or Command/Ctrl + Shift + S) for a note on the page,
  selected text, a Scripture verse or a captured YouTube moment. Choose its
  home: your private Reading Library, Scripture notes, Lecture, or encrypted
  Journal. On a talk, marks link to real saved timestamps. Chrome grants page
  access after explicit invocation. In the side panel, choose **Find notes and scan this page** to look up its notes; passive tab changes do not scan or transmit page URLs. Source links omit query strings and fragments except the validated YouTube video identifier. Invoke Feason on the talk if capture is unavailable.
- **Notebook:** notes from Scripture, Lecture and Reading Library in one view.
  Filter, reopen a note, add a line, or export the current view as Markdown or
  Print / Save PDF. Preview first: source titles, excerpts and links are
  included; private note text is opt-in. Encrypted Journal and Inner Mappings
  contents are not included.
- **Rooms:** local saved search terms and names for the current account. They
  are not synced or sent to the server. Sign-out or account change clears them.
  Open saved sources in the web Reading Library for additional tools.
- **Ponder:** recall due verses, compare locally, then record an explicit
  private grade. A failed grade stays due and does not publish an achievement.
  Reflect on older notes as well.
- **Seek:** find Scripture, words, your notes or ask Feasy. No question is sent
  merely by seeking or opening its composer. Provider consent appears when
  required and must be explicitly accepted; answers can contain errors.
- **Offline:** explicitly save public-domain WEB chapter text, with optional
  available chapter narration served by Feason. Settings → Saved offline
  chapters opens local text, audio controls (0.75–2× speed), and removal. Up to
  10 chapters / 150 MB. Public downloads survive sign-out; private items and
  edits are not downloaded or queued offline.
- **Inner Mappings:** prepare a temporary title and detail. Open Inner Mappings
  in the Feason website, unlock your vault yourself, create a point, and copy /
  paste the title and detail. The extension cannot read the vault or its keys;
  there is no automatic import or sync. Only explicit copy uses the clipboard.
  The queue is kept in session storage, bound to the current account and
  cleared when the browser restarts, account changes or you sign out.
- **Gleams:** choose a category, write, optionally attach a public source,
  verse and Resource image, preview and explicitly post. A private note is
  not published automatically. Draft images upload only when posting.

Open the side panel with Command/Ctrl + Shift + K and share a Gleam with
Command/Ctrl + Shift + G. Type `feason` then Tab in the address bar to seek.
The on-page selection pill is available only after Feason is invoked on that
page; there are no always-on content scripts or third-party host permissions.

## Install

[Chrome Web Store](https://chromewebstore.google.com/detail/feason-%E2%80%94-study-share/omkblpgeonilpgkdgieiingkigkhhfhn).
For local development use Chrome 116+, open `chrome://extensions`, enable
Developer mode, then Load unpacked and select this `extension/` directory.
The public key in the manifest fixes the extension ID and contains no private
credential. Only the supported Feason authorization flow supplies a token.
Sign-out and expired credentials clear the local credential; each surface and private request is bound to its own verified account and credential. Same-account reauthentication can restore an owned Gleam draft or receipt; another account cannot read or reuse it.

## Verify

From the source repository, Node 24+:

```sh
npm ci
npm test
npm run extension:package -- /tmp/feason-extension-2.0.0.zip
```

The optional browser acceptance uses an already installed Playwright package
and Chrome for Testing, a disposable profile, synthetic account and API
fixtures, and a dead proxy that blocks any non-intercepted external traffic.
It is not a live-account or OAuth test:

```sh
PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node scripts/notebook-chrome-acceptance.mjs
PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node scripts/page-scan-chrome-acceptance.mjs
```

The page-scan regression loads the packaged MV3 extension and checks reference
detection and pen injection on an intercepted Feason page (existing host
permission), denial on an ungranted origin, and no page-body transmission. It
does not grant `activeTab` on a real third-party page.

See `STORE_LISTING.md` for store review instructions and
`docs/chrome-web-store-release.md` for the protected release workflow. Never
put production credentials, actual user data or reviewer credentials in fixtures.
