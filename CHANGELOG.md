# Changelog

## 2.0.0

From a toolbox to a notebook, following the "Read with a pen" design.

- The toolbar button (Ctrl/Command+Shift+S) opens a note, ready to type. The page, selected passage, video moment and the verses found on the device attach themselves; Enter saves.
- The side panel (Ctrl/Command+Shift+K) has four tabs, This page · Notebook · Rooms · Ponder, with Seek on top. Seek answers a reference, a biblical word, your own notes, or a question for Feasy from one bar.
- A note is written into the notebook Feason already has: Scripture notes, Lecture, Reading Library, the sealed Journal (encrypted in this browser in Feason's own format), or a point kept for Inner Mappings.
- Ponder replaces Practice: due verses to recall, then your own older notes, three a day.
- Ten right-click items become four. The Gleam composer keeps its category colours, preview and explicit post.
- After Feason is opened on a page, selecting text shows a Note · Ask Feasy · Gleam pill and references get a verse card. There is still no always-on content script and no new permission.
- Not carried over yet: Markdown/print study export and the offline chapter audio player (chapters can still be kept offline from Seek).
- Known limits, set by the Feason server today: Scripture notes and memorization grades are refused from the extension origin (a Scripture note falls back to the Reading Library with its reference, and says so); Inner Mappings cannot be written from outside feason.com, so points wait on this device; note kinds are stored as tags; rooms are saved in Chrome sync storage.

## 1.4.1

- Simpler Gleam composer and tool selectors. Gleam kinds and the study tools use menus instead of a row of buttons (#4).
- Automatically attached links are stripped of query strings and fragments. A standard YouTube watch URL keeps one validated `v=` video ID and drops every other parameter (#5). Text you type or paste is left as written.
- The attachment card and the preview show the full outgoing link before posting.

## 1.4.0

- Page study tools and whole-library search, shipped to the Chrome Web Store on October 18, 2026. Local reference scanning, saved highlights, YouTube timestamps, address-bar lookup, and reviewed Flock study packs (#3).
