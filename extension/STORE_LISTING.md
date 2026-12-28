# Feason — Study & Share · 2.0.1

## Short description

A Scripture and study notebook in the margin of the web. Write notes on pages,
verses and sermons, seek your own words, and share Gleams.

## Long description

Read with a pen. Feason brings your Christian Scripture study beside the web
pages and talks you choose.

Write notes on pages, passages, Bible verses and captured sermon moments. See
them together in your private Notebook, keep local Rooms by topic, or return to
verses and older notes through Ponder. Search Scripture, biblical words and
your own account notes with Seek. Ask Feasy explicitly when you want help;
check its answers against Scripture.

Choose to keep public World English Bible chapter text offline, with optional
available Feason chapter narration. Read and listen without a connection.
Export selected notes as Markdown or print a study sheet, choosing whether to
include private note text.

Write a sealed Journal entry and save it in Feason. For Inner Mappings, prepare
a temporary point and copy it into a mapping you choose on the website; the
extension cannot open the encrypted mapping vault.

Compose a reflection, prayer, question, praise, resource or aphorism, attach
a verse or optional public source, preview, and explicitly post a Gleam.
Resource images remain local until posting.

The extension does not monitor browsing in the background. It can use the
current page’s address or selected content when you choose a page-related action,
such as saving a note. Sign in to your Feason account for private notebooks and sharing.

## Single purpose

Bring Feason’s Scripture study, note-taking and intentional sharing into an
explicitly invoked browser companion.

## URLs

- Homepage: https://www.feason.com/chrome-extension
- Privacy: https://www.feason.com/privacy
- Support: https://www.feason.com/contact

## Permission justifications

- `activeTab`: access the active tab after explicit invocation so a selected
  passage, page title, URL, and video moment can be attached to a note.
- `contextMenus`: explicitly prepare a Note, Ask Feasy, or Gleam from a page or
  selection.
- `identity`: launch Feason’s authorization flow and validate its callback.
- `sidePanel`: keep the notebook and practice tools accessible beside a page.
- `scripting`: capture selected text/video moments, seek a saved moment in the
  same talk, and identify references locally after explicit page access. The
  page body is not uploaded.
- `storage`: store the account credential, account-scoped local Rooms and
  practice progress, public offline chapter metadata and temporary session
  drafts/context. There is no background browsing-history collection.
- `https://www.feason.com/*`: connect only to Feason’s account, Scripture,
  reading, notes, practice, journal, Feasy, sharing and authorized chapter
  narration services.

No always-on content script, history permission, remote runtime code, or
third-party host permission.

## Privacy disclosure

Page references are identified locally after invocation. Tab navigation alone does not send the page URL. The member explicitly chooses the page-note lookup, and source URLs omit query strings and fragments except the validated YouTube video identifier. Only explicit note saves, questions,
source selections, or posts send their applicable bounded content to Feason.
Private notes are saved to the signed-in account, not published as Gleams.
Journal title and body are encrypted locally before saving. When you unlock
Journal, the entered account password or journal passphrase is sent to Feason
over HTTPS to verify it against the existing credential hash. The extension
does not persist the entered Journal credential. Inner Mappings vault
data and keys are not read or transmitted. Temporary mapping points can be
copied by the member into a mapping on the website; no automatic transfer.
Feasy provider permission, when required, is an explicit account-specific
choice. Public WEB downloads are stored locally and survive sign-out. Sign-out
clears credentials and private temporary browser state. Private operations require the initiating surface's verified account and account-specific credential binding. Resource images are
uploaded only on explicit posting. See Feason’s privacy policy for handling
of account data; there is no background browsing-history collection.

## Reviewer steps

Use a dedicated reviewer account supplied privately through the dashboard, not
a real member account or credentials committed to source.

1. Load/open Feason, sign in, and invoke it on a public HTTPS page. Select a
   short passage and choose Note; save to Reading Library and verify privately.
2. Open the side panel, then Notebook, Rooms and Ponder. Search John 15:5, save
   a Scripture note, add a verse to memorize and record an explicit grade.
   Verify a failed operation reports the error and does not change homes or
   advance the queue.
3. Invoke on a public YouTube talk, capture an available moment, save a lecture
   note, and reopen its timestamp. A missing active-page grant must not produce
   a fabricated timestamp.
4. In Notebook, preview Markdown export with private note text off and then
   on. Print / Save PDF locally. Prepare an Inner Mappings point, open the
   website, and manually place it if desired.
5. Download a public WEB chapter with available narration, disconnect, read
   and listen from Settings → Saved offline chapters, then remove the download.
6. If testing Feasy, explicitly press Ask; review any provider permission before
   accepting. A question must not be sent on search alone.
7. In Gleam, select Resource, attach a small supported image, preview, and
   post only with the reviewer account. Check the published result and remove any
   reviewer-created public test content.
8. Sign out and verify private session drafts, mapping queue, local Rooms,
   consent and credentials clear; public chapter downloads can remain.
