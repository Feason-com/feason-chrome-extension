// One document for three surfaces: the toolbar popup (a note, ready to
// type), the side panel (This page · Notebook · Rooms · Ponder, Seek on top)
// and the notebook in a full tab.
import { h, replace, icon, send, setAccountBinding, getAccountBinding, marked, hostOf, clockTime, relativeDay } from './ui.mjs';
import { FEASON_ORIGIN, CATEGORIES, categoryDetails, categoryLimit, gleamPayload, publicGleamSource, textLimitWithSource, draftFromContext, imageData, credentialBinding } from './shared.mjs';
import { videoTimestamp, sourceHref, checkRecall, CACHE_NAME, studyMarkdown } from './library.mjs';
import {
  KINDS, KIND_LABELS, HOMES, MARK_LABELS, FILTERS, suggestKind, noticed, anchorChoices, defaultAnchor, homesFor, homeReason,
  cardLabel, matchesTerms, ponderQueue, gradePreview, recallGaps, youtubeId, parseReference,
} from './notes.mjs';
import { sealEntry, openEntry, carriedBody } from './journal.mjs';

const app = document.getElementById('app');
const surface = new URLSearchParams(location.search).get('surface') || 'popup';
document.body.dataset.surface = surface;

const state = {
  signedIn: false, view: surface === 'popup' ? 'quick' : surface === 'tab' ? 'notebook' : 'page',
  context: { url: '', title: '', quote: '', references: [], themes: [] }, here: { notes: [], video: '' },
  book: null, books: [], filter: 'all', room: null, rooms: [], draft: null, seek: { query: '', scope: 'all', result: null, sealed: null },
  chat: null, ponder: { date: '', done: [], dismissed: [] }, opened: null, carried: [], gleam: null, postState: null, status: '',
};
let journalSecret = ''; // Held in memory while this surface is open; never written to disk.
let lastNonce = 0, epoch = 0, audioUrl = '';
function stopAudio() { if (audioUrl) URL.revokeObjectURL(audioUrl); audioUrl = ''; }
window.addEventListener('pagehide', stopAudio);

const today = () => new Date().toISOString().slice(0, 10);
const openUrl = url => chrome.tabs.create({ url });
const feason = path => openUrl(`${FEASON_ORIGIN}${path}`);
const kindChip = kind => kind ? h(`span.kind.${kind}`, { text: KIND_LABELS[kind] }) : null;
const mark = home => {
  const type = HOMES[home].mark;
  return h(`span.mark.${type}`, {}, type === 'sealed' ? icon('lock', 10, 2.4) : type === 'browser' ? icon('vault', 10, 2.4) : null, MARK_LABELS[type]);
};
const status = (text, error = false) => h(`p.status${error ? '.error' : ''}`, { role: 'status', text });

function go(view, patch = {}) {
  if (view !== state.view) stopAudio();
  Object.assign(state, patch, { view, status: '' });
  render();
}

async function guard(task, onError) {
  const generation = epoch;
  try { const result = await task(); return generation === epoch ? result : undefined; }
  catch (error) {
    if (generation !== epoch) return undefined;
    if (error.status === 401 || error.code === 'ACCOUNT_CHANGED') { setAccountBinding(null); state.signedIn = false; render(); return undefined; }
    if (onError) onError(error.message); else { state.status = error.message; render(); }
    return undefined;
  }
}

// ---------- Shell ----------

function render() {
  document.body.dataset.view = state.view;
  document.body.dataset.theme = state.view === 'ponder' ? 'night' : state.view === 'gleam' ? 'gleam' : 'day';
  if (state.view === 'gleam') document.body.dataset.category = state.gleam?.category || 'reflection';
  if (!state.signedIn && state.view !== 'downloads') return replace(app, signInView());
  if (state.view === 'quick') return replace(app, quickView());
  const full = { write: writeView, gleam: gleamView, journal: journalView, mapping: mappingView }[state.view];
  if (full && surface !== 'tab') return replace(app, full());
  const body = (full || { page: pageView, notebook: notebookView, rooms: roomsView, ponder: ponderView, seek: seekView, card: cardView, settings: settingsView, downloads: downloadsView, export: exportView }[state.view] || pageView)();
  if (surface === 'tab') return replace(app, tabTop(), h('div.tab-body', {}, body));
  return replace(app, panelTop(), body);
}

function tabs() {
  const due = ponderWaiting().length;
  const entries = [...(surface === 'tab' ? [] : [['page', state.here.video ? 'This talk' : 'This page']]), ['notebook', 'Notebook'], ['rooms', 'Rooms'], ['ponder', 'Ponder']];
  return h('nav.tabs', { 'aria-label': 'Feason' }, entries.map(([view, label]) =>
    h('button', { type: 'button', 'aria-current': state.view === view ? 'page' : null, onclick: () => open(view) }, label, view === 'ponder' && due ? h('span.count', { text: due }) : null)));
}

function seekField() {
  const input = h('input', { type: 'search', id: 'seekInput', value: state.seek.query, maxLength: 200, placeholder: 'Seek a verse, a word, a note you wrote…', 'aria-label': 'Seek' });
  const form = h('form.seek', { role: 'search', onsubmit: event => { event.preventDefault(); runSeek(input.value); } }, icon('seek', 17), input, h('span.key', { text: '⌘K' }));
  return form;
}

function panelTop() {
  return h('header.top', {},
    h('div.brand-row', {}, h('img', { src: 'feason-logo.png', alt: '' }), h('span.name', { text: 'Feason' }),
      state.view === 'seek' ? h('button.back.push', { type: 'button', text: 'Back to page', onclick: () => open('page') })
        : h('button.icon-btn.push', { type: 'button', 'aria-label': 'Settings', onclick: () => go('settings') }, icon('settings', 18, 1.6))),
    seekField(), tabs());
}

function tabTop() {
  return h('header.tab-top', {},
    h('div.brand-row', {}, h('img', { src: 'feason-logo.png', alt: '' }), h('span.name', { text: 'Feason' })),
    tabs(), seekField(),
    h('button.btn', { type: 'button', onclick: () => startNote({}) }, icon('pen', 14), 'Write a note'),
    h('button.icon-btn', { type: 'button', 'aria-label': 'Settings', onclick: () => go('settings') }, icon('settings', 18, 1.6)));
}

async function open(view) {
  go(view);
  if (view === 'page') await loadPage();
  if (['notebook', 'rooms', 'ponder'].includes(view) && !state.book) await loadBook();
}

function signInView() {
  const button = h('button.btn.tall', { type: 'button', text: 'Sign in to Feason', onclick: async () => {
    button.disabled = true;
    const result = await send('feason:sign-in').catch(() => null);
    if (!result?.ok) { button.disabled = false; message.textContent = result?.error || 'Sign-in did not finish. Try again.'; }
  } });
  const message = status(state.status, true);
  return h('section.sign-in', {}, h('img', { src: 'feason-logo.png', alt: '' }), h('p.label', { text: 'A notebook in the margin of the web' }),
    h('h1', { text: 'Read with a pen.' }), h('p', { text: 'Write while you read and watch. Every note finds its home in the Feason you already use.' }), button, h('button.btn.ghost', { type: 'button', text: 'Saved offline chapters', onclick: openDownloads }), message);
}

// ---------- Loading ----------

async function loadPage(explicit = false) {
  const generation = epoch, binding = getAccountBinding();
  const context = await guard(() => send('feason:context', { read: explicit, pen: explicit }, binding));
  if (!context || generation !== epoch) return;
  state.context = context;
  state.here = { notes: [], video: '', searched: false };
  if (!explicit || !context.readable) {
    if (explicit && context.url) state.status = 'Choose Feason from the page toolbar first, then find its notes.';
    if (!state.book) await loadBook();
    if (generation === epoch) render();
    return;
  }
  const here = await guard(() => send('feason:here', { url: context.url }, binding));
  if (!here || generation !== epoch) return;
  state.here = { ...here, searched: true };
  const timeline = here.video ? await send('feason:video-state', { videoId: here.video }, binding).catch(() => null) : null;
  if (generation !== epoch) return;
  state.here.timeline = timeline;
  if (!state.book) await loadBook();
  if (generation === epoch) render();
}

async function loadBook(force = false) {
  if (state.book && !force) return;
  const book = await guard(() => send('feason:notebook')); if (book) { state.book = book; render(); }
}

function ponderWaiting() {
  if (!state.book) return [];
  const queue = ponderQueue({ due: state.book.due, notes: state.book.notes, dismissed: state.ponder.dismissed });
  return state.ponder.date === today() ? queue.filter(entry => !state.ponder.done.includes(entry.id)) : queue;
}

async function ponderDone(id, dismissNote) {
  const fresh = state.ponder.date === today() ? state.ponder : { ...state.ponder, date: today(), done: [] };
  state.ponder = { ...fresh, done: [...fresh.done, id], dismissed: dismissNote ? [...fresh.dismissed, dismissNote].slice(-300) : fresh.dismissed };
  await guard(() => send('feason:local-save', { key: 'feasonPonder', value: state.ponder }));
  render();
}

// ---------- Notes: writing ----------

function startNote(context, text = '') {
  const merged = { ...state.context, ...context };
  const anchor = defaultAnchor(merged);
  state.draft = { text, context: merged, anchor, home: homesFor(anchor, merged, state.books)[0], kind: suggestKind(text), kindChosen: false, ponder: true, memorize: Boolean(context.memorize) };
  go(surface === 'popup' ? 'quick' : 'write');
}

function kindChips(draft, rerender) {
  return KINDS.map(kind => h(`button.chip.kind-${kind}`, { type: 'button', 'aria-pressed': String(draft.kind === kind), text: KIND_LABELS[kind], onclick: () => { draft.kind = kind; draft.kindChosen = true; rerender(); } }));
}

async function saveDraft(report) {
  const draft = state.draft;
  if (draft.home === 'journal') { state.carried = draft.text.trim() ? [{ text: draft.text.trim() }] : []; return go('journal', { journalStep: journalSecret ? 'write' : 'unlock' }); }
  if (draft.home === 'mapping') return go('mapping');
  const alsoVerse = draft.home === 'lecture' && draft.alsoVerseOptIn ? noticed(draft.text, state.books).references.find(reference => parseReference(reference, state.books)?.verse) : '';
  const saved = await guard(() => send('feason:note-save', { draft: { ...draft, alsoVerse } }), report);
  if (!saved) return undefined;
  state.book = null; state.draft = null;
  if (saved.secondaryFailed) state.secondaryRetry = { kind: saved.secondaryFailed, reference: saved.secondaryReference, text: draft.text };
  const where = saved.home === 'scripture' ? `Noted beside ${saved.reference}.` : saved.home === 'lecture' ? `Noted in Lecture${saved.beside ? ', and beside the verse' : ''}.` : 'Noted.';
  return where + (saved.memorized ? ' Added to your memory queue.' : saved.secondaryFailed ? ' Primary note saved; the optional second action did not complete. Check the destination before retrying separately below.' : saved.secondarySkipped ? ' No single Scripture verse was recognized; no second copy was created.' : '');
}

function quickView() {
  const draft = state.draft ||= (startDraftOnly(), state.draft);
  const context = draft.context, found = { references: context.references || [], themes: context.themes || [] };
  const message = status(state.status);
  const textarea = h('textarea.field', { rows: 3, value: draft.text, maxLength: 12000, 'aria-label': 'Your note', placeholder: 'What is worth keeping?' });
  const chips = h('div.chips');
  const drawChips = () => replace(chips, kindChips(draft, drawChips), !draft.kindChosen && draft.kind === 'question' ? h('span.meta', { text: 'suggested by the “?”' }) : null);
  drawChips();
  textarea.addEventListener('input', () => { draft.text = textarea.value; if (!draft.kindChosen) { draft.kind = suggestKind(draft.text); drawChips(); } });
  const save = async () => {
    message.textContent = 'Saving…';
    const done = await saveDraft(text => { message.textContent = text; message.classList.add('error'); });
    if (done) { message.textContent = done; if (state.secondaryRetry) { go('notebook', { status: done }); void loadBook(); return; } setTimeout(() => window.close(), done.length > 12 ? 2200 : 800); }
  };
  textarea.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void save(); }
    if (event.key === 'Escape') { event.preventDefault(); draft.text = ''; if (draft.home !== 'library') { draft.home = 'library'; draft.anchor = 'page'; } void save(); }
  });
  const toPanel = async () => { await send('feason:session-save', { key: 'feasonSelection', value: { view: 'write', draft: { ...draft, text: textarea.value }, nonce: Date.now() } }); await send('feason:open-panel').catch(() => {}); window.close(); };
  setTimeout(() => textarea.focus(), 0);
  return h('section.quick', {},
    h('div.head', {}, h('h1', { text: 'New note' }), h('span.private', {}, icon('lock', 12, 2), 'Private to you')),
    context.quote ? h('figure.card.highlight', {}, h('blockquote.quote-line', { text: `${context.quote.slice(0, 280)}”` }), h('figcaption.meta', { text: `Written on this passage · ${context.title || hostOf(context.url)}` }))
      : context.url ? h('p.meta', { text: `Written on ${context.title || hostOf(context.url)}` }) : h('p.meta', { text: 'Open a page to write on it, or keep this in your journal.' }),
    textarea, chips,
    found.references.length || found.themes.length ? h('div.section', {}, h('span.label', { text: 'Feason noticed · on your device' }),
      h('div.chips', {}, found.references.map(reference => h('span.ref', { text: reference })), found.themes.map(theme => h('span.theme', { text: theme })))) : null,
    h('div.goes', {}, h('span.label', { text: 'Goes to' }), h('strong', { text: HOMES[draft.home].label }), mark(draft.home), h('button.text-btn', { type: 'button', text: 'Change', onclick: toPanel })),
    h('div.keys', {}, h('span', {}, h('strong', { text: '↵ Save' }), ' · Esc keeps the page only'), h('button.text-btn', { type: 'button', text: 'Open panel', onclick: async () => { await send('feason:open-panel').catch(() => {}); window.close(); } })),
    message);
}
function startDraftOnly() {
  const anchor = defaultAnchor(state.context);
  state.draft = { text: '', context: state.context, anchor, home: homesFor(anchor, state.context, state.books)[0], kind: 'reflection', kindChosen: false, ponder: true, memorize: false };
}

function writeView() {
  const draft = state.draft ||= (startDraftOnly(), state.draft);
  const context = draft.context, message = status(state.status);
  const report = text => { message.textContent = text; message.classList.add('error'); };
  const save = async () => { message.textContent = 'Saving…'; const done = await saveDraft(report); if (done) { await open(surface === 'tab' ? 'notebook' : 'page'); state.status = done; render(); } };
  const textarea = h('textarea', { value: draft.text, maxLength: 12000, 'aria-label': 'Your note', placeholder: 'Write your note…' });
  const linked = h('span.meta');
  const kinds = h('div.chips'), homes = h('fieldset'), anchors = h('div.chips'), written = h('div');
  const drawLinked = () => { const refs = noticed(draft.text, state.books).references; replace(linked, refs.length ? [icon('link', 12, 2), ` ${refs.join(' · ')} linked`] : ''); };
  const drawKinds = () => replace(kinds, h('span.label', { text: 'Kind' }), kindChips(draft, drawKinds));
  const drawHomes = () => {
    const available = homesFor(draft.anchor, context, state.books);
    if (!available.includes(draft.home)) draft.home = available[0];
    const detail = { scripture: `Beside ${context.reference} in your Bible`, lecture: 'With this talk, at its moment', library: 'With this page and its passage', journal: 'Encrypted in this browser before saving', mapping: 'A point on one of your maps' };
    replace(homes, h('legend.label', { text: 'Where this note lives' }), available.map(home => h('label.option', {},
      h('input', { type: 'radio', name: 'home', checked: draft.home === home, onchange: () => { draft.home = home; } }),
      h('span.body', {}, h('strong', { text: HOMES[home].label }), h('span', { text: detail[home] })), mark(home))),
    h('p.meta', { text: `Chosen for you, ${homeReason(draft.anchor)}. Change it in one tap.` }));
  };
  const drawAnchor = () => {
    replace(anchors, anchorChoices(context).map(choice => h('button.chip', { type: 'button', 'aria-pressed': String(draft.anchor === choice.type), text: choice.label, onclick: () => { draft.anchor = choice.type; drawAnchor(); drawHomes(); } })));
    replace(written, draft.anchor === 'verse' ? h('div.card.highlight', {}, h('span.label', { text: `${context.reference} · WEB` }), h('p.serif', { id: 'anchorVerse', text: context.verseText || '' }))
      : draft.anchor === 'passage' ? h('div.card.highlight', {}, h('p.quote-line', { text: `${context.quote}”` }), h('span.meta', { text: context.title || hostOf(context.url) }))
      : draft.anchor === 'moment' ? h('div.card.moment', {}, h('span.stamp.now', { text: videoTimestamp(context.mediaSeconds) }), h('p.serif', { text: context.title || 'This talk' }))
      : draft.anchor === 'page' ? h('div.card', {}, h('p.display', { text: context.title || hostOf(context.url), style: 'font-size:19px' }), h('span.meta', { text: hostOf(context.url) }))
      : h('p.meta', { text: 'A note that stands on its own.' }));
  };
  textarea.addEventListener('input', () => { draft.text = textarea.value; if (!draft.kindChosen) { draft.kind = suggestKind(draft.text); drawKinds(); } drawLinked(); });
  textarea.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } });
  drawLinked(); drawKinds(); drawAnchor(); drawHomes();
  if (context.reference && !context.verseText) send('feason:passage', { reference: context.reference }).then(data => { context.verseText = data.verses.map(verse => verse.text).join(' '); const node = document.getElementById('anchorVerse'); if (node) node.textContent = context.verseText; }, () => {});
  setTimeout(() => textarea.focus(), 0);
  return [
    h('header.sub-head', {}, h('button.back', { type: 'button', text: surface === 'tab' ? '← Notebook' : '← This page', onclick: () => open(surface === 'tab' ? 'notebook' : 'page') }), h('h1', { text: 'New note' }), h('button.btn', { type: 'button', text: 'Save ↵', onclick: save })),
    h('div.view', {},
      h('section.section', {}, h('h2.label', { text: 'Written on' }), written, anchors),
      h('section.editor', { 'aria-label': 'Your note' }, textarea, linked),
      kinds, homes,
      h('div.chips', {},
        context.reference && ['scripture','library'].includes(draft.home) ? h('label.check', {}, h('input', { type: 'checkbox', checked: draft.memorize, onchange: event => { draft.memorize = event.target.checked; } }), 'Memorize this verse when saving to Scripture or Reading Library') : null,
        youtubeId(context.url) ? h('label.check', {}, h('input', { type: 'checkbox', checked: draft.alsoVerseOptIn, onchange: event => { draft.alsoVerseOptIn = event.target.checked; } }), 'Also copy to the first Scripture verse mentioned (if saving to Lecture)') : null,
        h('label.check', {}, h('input', { type: 'checkbox', checked: draft.ponder, onchange: event => { draft.ponder = event.target.checked; } }), 'Bring it back in Ponder')),
      message),
    h('footer.foot.meta', {}, icon('lock', 13, 2), 'Private to you. Never posted unless you share it as a Gleam.'),
  ];
}

// ---------- This page / This talk ----------

function noteCard(note, { compact = true } = {}) {
  const place = note.home === 'scripture' ? 'Scripture notes · beside the verse' : HOMES[note.home].label;
  return h('article.card', { class: note.shape === 'moment' ? 'moment' : '' },
    note.shape === 'moment' ? h('button.stamp', { type: 'button', text: videoTimestamp(note.seconds), title: 'Return to this moment', onclick: () => send('feason:seek-video', { seconds: note.seconds, videoId: youtubeId(note.url) }).catch(() => openUrl(sourceHref({ url: note.url, mediaSeconds: note.seconds }))) }) : null,
    h('div', { style: 'min-width:0;flex:1;display:flex;flex-direction:column;gap:6px' },
      note.quote ? h(`span.quote-line${compact ? '.clip' : ''}`, { text: `${note.quote}”` }) : null,
      note.reference && note.shape !== 'verse' ? h('span', {}, h('span.ref', { text: note.reference })) : null,
      note.shape === 'verse' ? h('span', {}, h('span.ref', { text: note.reference })) : null,
      note.text ? h('p.note-text', { text: note.text }) : h('p.meta', { text: 'Kept without a note.' }),
      h('div.row.meta', {}, kindChip(note.kind), place,
        h('button.text-btn.push', { type: 'button', text: note.text ? 'Open →' : 'Add yours →', onclick: () => go('card', { opened: note }) }))));
}

function pageView() {
  const { context, here } = state, talk = Boolean(here.video);
  const notes = talk ? [...here.notes].sort((a, b) => (a.seconds ?? 0) - (b.seconds ?? 0)) : here.notes;
  const daily = state.book?.today || {}, due = state.book?.due || [];
  const rows = [];
  if (daily.resume?.bookName) rows.push(['book', `${daily.resume.bookName} ${daily.resume.chapter} is where you are reading`, 'Open →', () => feason(`/scripture/${daily.resume.bookSlug}/${daily.resume.chapter}`)]);
  if (due.length) rows.push(['cycle', `${due[0].ref_label || 'A verse'} is in your memory queue`, 'Due today', () => open('ponder')]);
  for (const reference of (context.references || []).slice(0, 2)) rows.push(['pen', `This page quotes ${reference}`, 'Note →', () => startNote({ reference, prefer: 'verse' })]);
  const input = h('input', { type: 'text', maxLength: 5000, placeholder: talk ? 'What is worth keeping from this moment?' : 'Write a note on this page…', 'aria-label': talk ? 'New note on this talk' : 'New note on this page' });
  const pause = h('input', { type: 'checkbox', checked: true });
  const message = status(state.status);
  let moment = null, capture;
  input.addEventListener('focus', () => {
    if (talk) capture = (pause.checked ? send('feason:video-pause', { videoId: here.video }) : send('feason:video-state', { videoId: here.video }).then(data => data.seconds))
      .then(seconds => { moment = Number.isInteger(seconds) ? seconds : null; }).catch(() => { moment = null; });
  });
  const quickSave = async event => {
    event.preventDefault();
    const generation = epoch;
    const text = input.value.trim();
    if (!text) return startNote({});
    if (talk) {
      await capture;
      if (generation !== epoch) return;
      if (!Number.isInteger(moment)) { message.textContent = 'Open the talk and select Feason to capture its current moment.'; return; }
    }
    const draftContext = { ...context, mediaSeconds: talk ? moment : null };
    state.draft = { text, context: draftContext, anchor: talk ? 'moment' : 'page', home: talk ? 'lecture' : 'library', kind: suggestKind(text), ponder: true };
    message.textContent = 'Saving…';
    const done = await saveDraft(error => { message.textContent = error; message.classList.add('error'); });
    if (done) { await loadPage(true); state.status = done; render(); }
  };
  return [
    h('div.view', {},
      context.url ? h('section.page-head', {}, h('span.favicon', { text: (context.title || hostOf(context.url) || 'F').trim().charAt(0).toUpperCase() }),
        h('div', { style: 'min-width:0' }, h('p.title', { text: context.title || hostOf(context.url) }),
          h('span.meta', { text: `${hostOf(context.url)} · ${notes.length ? `${notes.length} note${notes.length === 1 ? '' : 's'} here` : here.searched ? 'no notes here yet' : 'not searched yet'}` })))
        : h('p.empty', { text: 'Open a page, an article or a talk. Click Feason there and the page attaches itself to your note.' }),
      context.url ? h('button.btn.small.ghost', { type: 'button', text: 'Find notes and scan this page', onclick: () => loadPage(true) }) : null,
      talk ? h('p.meta', {}, 'Saved to Lecture on Feason · ', h('a', { text: 'Open the room', onclick: () => feason(`/discernment/lecture?v=${here.video}`) })) : null,
      talk ? talkTimeline(here.timeline, notes) : null,
      rows.length ? h('section.from-feason', {}, h('h2.label', { text: 'From your Feason' }), rows.map(([name, text, action, onclick]) => h('button', { type: 'button', onclick }, icon(name, 16, 1.6), h('span', { text }), h('span.go', { text: action })))) : null,
      h('section.section', {},
        h('div.section-head', {}, h('h2.label', { text: `Your notes here · ${notes.length}` }), h('span.meta', { text: talk ? 'in talk order' : 'newest first' })),
        notes.length ? notes.map(note => noteCard(note)) : h('p.empty', { text: context.readable === false && context.url ? 'Click the Feason button on this page to let the pen read your selection and find its verses.' : 'Select a passage and choose Note, or write below. Your words are the note; the page is only its anchor.' })),
      message, retrySecondary()),
    h('form.foot', { onsubmit: quickSave, style: talk ? 'flex-wrap:wrap' : '' },
      talk ? h('label.check', { style: 'width:100%' }, pause, 'Pause while I write') : null,
      h('label.write-bar', {}, icon('pen', 15), input, h('span.key', { text: '↵' })),
      h('button.icon-btn.round', { type: 'button', 'aria-label': 'Ask Feasy about this page', onclick: () => go('seek', { seek: { ...state.seek, ask: true, selection: context.quote || context.title, result: null, query: '' } }) }, icon('star', 16))),
  ];
}

// ---------- Notebook, a note opened, rooms ----------

function wallCard(note) {
  const open = () => go('card', { opened: note });
  if (note.shape === 'study') return h('button.card.feasy', { type: 'button', onclick: open }, h('span.label', { text: 'Study' }), h('p.note-text', { text: note.title }), note.text ? h('p.meta', { text: note.text.slice(0, 160), style: 'color:#d8d1c3' }) : null);
  return h(`button.card${note.text ? '' : '.kept'}`, { type: 'button', onclick: open },
    h('div.row', {}, kindChip(note.kind), h('span.label', { text: cardLabel(note) })),
    note.shape === 'moment' ? h('span', {}, h('span.stamp.now', { text: `▶ ${videoTimestamp(note.seconds)}` })) : null,
    note.text ? h('p.note-text', { text: note.text }) : null,
    note.quote ? h('p.quote-line', { text: `${note.quote.slice(0, 220)}”` }) : null,
    note.reference && note.shape !== 'verse' ? h('span', {}, h('span.ref', { text: note.reference })) : null,
    note.url ? h('span.meta', { text: note.shape === 'moment' ? note.title : `${note.title ? `${note.title} · ` : ''}${hostOf(note.url)}` }) : null,
    !note.text ? h('span.text-btn', { text: 'Why did you keep this? →' }) : null);
}

function retrySecondary() {
  const retry = state.secondaryRetry;
  if (!retry) return null;
  return h('div.card', {}, h('p', { text: 'Your note was saved. Check the destination before retrying, in case it was completed despite an interrupted response. The optional ' + (retry.kind === 'memorize' ? 'memorization' : 'Scripture copy') + ' did not complete.' }),
    h('button.btn.small', { type: 'button', text: retry.kind === 'memorize' ? 'Retry memorization only' : 'Retry Scripture copy only', onclick: async () => {
      const binding = getAccountBinding();
      const result = await guard(() => retry.kind === 'memorize' ? send('feason:practice-reference', { reference: retry.reference }, binding) : send('feason:note-save', { draft: { home: 'scripture', anchor: 'verse', text: retry.text, context: { reference: retry.reference } } }, binding));
      if (result) { state.secondaryRetry = null; state.status = 'Optional action completed.'; render(); }
    } }), h('button.text-btn', { type: 'button', text: 'Dismiss', onclick: () => { state.secondaryRetry = null; render(); } }));
}
function notebookView() {
  if (!state.book) return h('div.view', {}, status(state.status || 'Opening your notebook…'), retrySecondary());
  const { notes, unavailable, today: daily } = state.book;
  const room = state.room, filter = FILTERS.find(entry => entry[0] === state.filter) || FILTERS[0];
  const shown = notes.filter(note => (room ? matchesTerms(note, room.terms) : true) && filter[2](note));
  const todays = notes.filter(note => String(note.at || '').slice(0, 10) === today() && note.text), waiting = ponderWaiting();
  const head = [
    daily?.verse?.ref ? h('article.card.today', {}, h('span.label', { text: `Today · ${daily.verse.ref}` }), h('p.verse-line', { text: daily.verse.text })) : null,
    todays.length ? h('article.card.today', {}, h('span.label', { text: 'Today’s notes' }), h('p.note-text', { text: `${todays.length} written today` }), h('button.text-btn', { type: 'button', text: 'Close the day in your journal →', onclick: () => go('journal', { journalStep: 'choose', carried: [] }) })) : null,
    waiting.length ? h('article.card.dark', {}, h('span.label', { text: `Ponder · ${waiting.length} waiting`, style: 'color:#d9c08a' }), h('p.serif', { text: 'Your own words, one at a time.', style: 'font-size:17px' }), h('button.text-btn', { type: 'button', text: 'Begin →', style: 'color:#e2c57e;text-align:left', onclick: () => open('ponder') })) : null,
  ];
  return h('div.view', { style: surface === 'tab' ? 'padding:0;overflow:visible' : '' },
    room ? h('div.section-head', {}, h('h1.display', { text: room.name, style: 'font-size:34px' }), h('div.chips', {},
      h('button.btn.small.ghost', { type: 'button', text: 'Prepare Flock study pack →', onclick: () => { const ids = shown.filter(note => note.home === 'library').slice(0, 10).map(note => note.sourceId); if (ids.length) feason(`/reading-inbox/pack?items=${ids.join(',')}`); } }),
      h('button.text-btn', { type: 'button', text: 'All notes', onclick: () => go('notebook', { room: null }) }))) : null,
    h('div.chips', {}, h('button.btn.small.ghost', { type: 'button', text: 'Export notes', onclick: () => go('export', { exportNotes: shown }) })),
    h('div.filters', {}, FILTERS.map(([key, label, test]) => h('button.chip.filter', { type: 'button', 'aria-pressed': String(state.filter === key), text: key === 'kept' ? `${label} · ${notes.filter(test).length}` : label, onclick: () => go('notebook', { filter: key }) }))),
    state.status ? status(state.status) : null, retrySecondary(),
    unavailable.length ? status(`${unavailable.join(' and ')} could not be read just now.`, true) : null,
    surface !== 'tab' ? h('button.text-btn', { type: 'button', text: 'Open your notebook in a full tab ↗', style: 'text-align:left', onclick: () => openUrl(chrome.runtime.getURL('app.html?surface=tab')) }) : null,
    h('div.wall', {}, room || state.filter !== 'all' ? null : head, shown.map(wallCard)),
    shown.length ? null : h('p.empty', { text: 'Nothing here yet. Select a passage on any page and choose Note.' }),
    h('p.tab-foot', {}, `${notes.length} notes · private to you. Nothing here is shared unless you post it as a Gleam.`));
}

function cardView() {
  const note = state.opened, message = status(state.status);
  const line = h('textarea.field', { rows: 2, maxLength: 5000, placeholder: note.text ? 'Add a line to this note' : 'Why did you keep this?', 'aria-label': 'Add a line' });
  const add = async () => {
    const saved = await guard(() => send('feason:note-line', { note: { home: note.home, sourceId: note.sourceId, text: note.text, raw: note.raw }, line: line.value }), text => { message.textContent = text; message.classList.add('error'); });
    if (saved) { state.book = null; note.text = note.text ? `${note.text}\n\n${line.value.trim()}` : line.value.trim(); state.status = 'Noted.'; render(); void loadBook(); }
  };
  const href = note.url ? sourceHref({ url: note.url, mediaSeconds: note.seconds, locator: note.raw?.locator }) : '';
  const carry = (label, action, onclick) => h('div.carry', {}, h('span', { text: label }), h('button.text-btn', { type: 'button', text: action, onclick }));
  return h('div.view', { style: surface === 'tab' ? 'padding:0;overflow:visible' : '' },
    h('div.section-head', {}, h('button.back', { type: 'button', text: '← Notebook', onclick: () => open('notebook') }),
      href ? h('button.text-btn', { type: 'button', text: note.shape === 'moment' ? 'Open at this moment ↗' : 'Open at this passage ↗', onclick: () => openUrl(href) }) : null),
    h('div.opened', {},
      h('div.main', {},
        note.url ? h('span.meta', { text: `${hostOf(note.url)}${note.title ? ` · ${note.title}` : ''}` }) : null,
        note.quote ? h('div', {}, h('p.label', { text: 'Written on' }), h('p.written-on', { text: note.quote })) : note.reference ? h('span', {}, h('span.ref', { text: note.reference })) : null,
        h('div.row', { style: 'display:flex;gap:8px;align-items:center' }, h('span.label', { text: `Your note · ${relativeDay(note.at)} ${clockTime(note.at)}` }), kindChip(note.kind)),
        note.text ? h('p.big', { text: note.text }) : h('p.meta', { text: 'Kept without a note.' }),
        line, h('div.chips', {}, h('button.btn.small', { type: 'button', text: 'Add a line', onclick: add })), message),
      h('div.side', {},
        h('p.label', { text: 'Where it lives' }), h('div.card', {}, h('div.row', {}, h('strong', { text: HOMES[note.home].label }), h('span.push', {}, mark(note.home)))),
        h('p.label', { text: 'Carry it on Feason' }),
        carry('Journal · write about this, sealed', 'Write →', () => go('journal', { carried: note.text ? [note] : [], journalStep: journalSecret ? 'write' : 'unlock' })),
        carry('Inner Mappings · a point on your map', 'Place →', () => { state.draft = { text: note.text, kind: note.kind || suggestKind(note.text), context: { url: note.url } }; go('mapping'); }),
        carry('Ask Feasy about this', 'Ask →', () => go('seek', { seek: { ...state.seek, ask: true, selection: note.quote || note.text, result: null, query: '' } })),
        carry('Share as a Gleam', 'Share →', () => startGleam({ quote: note.quote || note.text, url: note.url, title: note.title })),
        note.home === 'library' ? carry('Open in your Reading Library', 'Open ↗', () => feason('/reading-inbox')) : null)));
}

function roomsView() {
  const notes = state.book?.notes || [];
  const name = h('input', { maxLength: 60, placeholder: 'New room: Grace', 'aria-label': 'Room name' });
  const terms = h('input', { maxLength: 200, placeholder: 'Fill this room with: grace, Ephesians 2', 'aria-label': 'Fill this room with' });
  const match = h('span.meta', { text: 'A room is just a seek you keep.' });
  const parse = () => [name.value, ...terms.value.split(',')].map(term => term.trim()).filter(Boolean).slice(0, 8);
  const count = () => { const list = parse(); match.textContent = list.length ? `${notes.filter(note => matchesTerms(note, list)).length} notes you wrote already match` : 'A room is just a seek you keep.'; };
  name.addEventListener('input', count); terms.addEventListener('input', count);
  const create = async event => {
    event.preventDefault();
    if (!name.value.trim()) return;
    state.rooms = [...state.rooms, { id: crypto.randomUUID(), name: name.value.trim(), terms: parse() }].slice(-40);
    await guard(() => send('feason:local-save', { key: 'feasonRooms', value: state.rooms })); render();
  };
  const remove = async room => { state.rooms = state.rooms.filter(entry => entry.id !== room.id); await guard(() => send('feason:local-save', { key: 'feasonRooms', value: state.rooms })); render(); };
  return h('div.view', { style: surface === 'tab' ? 'padding:0;overflow:visible' : '' },
    h('div', {}, h('h1.display', { text: 'Rooms', style: 'font-size:40px' }), h('p.serif', { text: 'A room is a seek you keep. Name it once and it fills itself with every note, verse and page that belongs there.', style: 'font-size:17px;color:var(--ink-3);max-width:560px' })),
    h('div.rooms', {},
      state.rooms.map(room => {
        const inside = notes.filter(note => matchesTerms(note, room.terms)), preview = inside.find(note => note.quote || note.text);
        return h('div.room', {},
          h('h3', {}, h('button.text-btn', { type: 'button', text: room.name, style: 'font:inherit;color:inherit;padding:0;text-align:left', onclick: () => go('notebook', { room, filter: 'all' }) }), h('small', { text: `${inside.length} notes` })),
          preview ? h('p.preview', { text: `“${(preview.quote || preview.text).slice(0, 110)}”` }) : null,
          h('div.terms', { style: 'display:flex;justify-content:space-between;gap:8px' }, h('span', { text: room.terms.join(' · ') }), h('button.text-btn', { type: 'button', text: 'Remove', style: 'padding:0', onclick: () => remove(room) })));
      }),
      notes.filter(note => note.shape === 'study').map(study => h('button.room', { type: 'button', onclick: () => go('card', { opened: study }) }, h('span.label', { text: 'Study' }), h('h3', { text: study.title }), h('span.terms', { text: 'Saved with its passage and Feasy conversation' }))),
      h('form.room.new', { onsubmit: create }, name, terms, match, h('button.btn.small', { type: 'submit', text: 'New room' }))));
}

// ---------- Seek ----------

async function runSeek(query) {
  const text = String(query || '').trim();
  go('seek', { seek: { query: text, scope: 'all', result: null, sealed: null, ask: false } });
  if (!text) return;
  const result = await guard(() => send('feason:seek', { query: text }));
  if (result && state.seek.query === text) { state.seek.result = result; render(); }
}

async function ask(question, selection = '', agreeVersion = '') {
  const generation = epoch, binding = getAccountBinding();
  if (agreeVersion && !await guard(() => send('feason:feasy-agree', { version: agreeVersion }, binding))) return;
  if (generation !== epoch || !state.signedIn) return;
  state.chat = { status: 'pending', query: question, text: '', passages: [] }; render();
  void guard(() => send('feason:ask', { question, selection, threadId: '' }, binding));
}

function feasyBlock() {
  const { seek, chat } = state, preset = seek.result?.question || (seek.ask ? '' : '');
  const input = h('textarea.field', { rows: 2, maxLength: 350, value: preset || (seek.ask ? '' : seek.query), placeholder: 'How does this relate to Scripture?', 'aria-label': 'Your question for Feasy', style: 'font-size:17px' });
  const book = number => state.books.find(entry => entry.number === number);
  return h('section.ask', {},
    h('span.label', {}, icon('star', 12), 'Ask Feasy'),
    seek.selection ? h('p.quote-line', { text: `${String(seek.selection).slice(0, 200)}”` }) : null,
    input,
    h('div.section-head', { style: 'align-items:center' }, h('span.meta', { text: seek.selection ? 'Sends your question and this excerpt; answers cite their passages.' : 'Sends only your question; answers cite their passages.' }),
      h('button.btn', { type: 'button', text: 'Ask', disabled: chat?.status === 'pending', onclick: () => input.value.trim() && ask(input.value.trim(), seek.selection || '') })),
    chat?.status === 'pending' && !chat.text ? status('Feasy is reading…') : null,
    chat?.text ? h('p.answer', { text: chat.text }) : null,
    chat?.passages?.length ? h('div.chips', {}, chat.passages.slice(0, 8).map(p => h('button.ref', { type: 'button', text: `${book(p.book_num)?.name || 'Book'} ${p.chapter}:${p.verse}`, onclick: () => runSeek(`${book(p.book_num)?.name} ${p.chapter}:${p.verse}`) }))) : null,
    chat?.status === 'success' ? h('div.chips', {}, h('span.meta', { text: 'Feasy can be wrong. Read the passages it cites.' }), chat.threadId ? h('button.text-btn', { type: 'button', text: 'Continue on Feason ↗', onclick: () => feason(`/intelligence?razon=${chat.threadId}`) }) : null) : null,
    chat?.needsPermission ? h('div.card', {}, h('p.meta', { text: chat.disclosure || 'Feasy sends your question to its AI providers to answer it.' }), h('button.btn.small', { type: 'button', text: 'Agree and ask', onclick: () => ask(chat.query, seek.selection || '', chat.version) }))
      : chat?.status === 'error' ? status(chat.error, true) : null);
}

function seekView() {
  const { seek } = state, result = seek.result, scope = seek.scope;
  const show = part => scope === 'all' || scope === part;
  const pick = (key, label) => h('button.chip.filter', { type: 'button', 'aria-pressed': String(scope === key), text: label, onclick: () => { seek.scope = key; render(); } });
  const unlock = async () => {
    if (!journalSecret) return go('journal', { journalStep: 'unlock', carried: [], afterUnlock: 'seek' });
    const entries = await guard(() => send('feason:journal-list'));
    if (!entries) return;
    const generation = epoch, secret = journalSecret;
    const opened = [];
    for (const entry of entries) { try { const plain = await openEntry(secret, entry); if (`${plain.title} ${plain.body}`.toLowerCase().includes(seek.query.toLowerCase())) opened.push({ ...plain, id: entry.id }); } catch { /* Sealed with another secret. */ } }
    if (generation !== epoch) return;
    seek.sealed = opened; render();
  };
  const noteRow = note => h('button.result-row', { type: 'button', onclick: () => go('card', { opened: note }) },
    h(`span.glyph${note.shape === 'verse' ? '.verse' : note.shape === 'moment' ? '.moment' : ''}`, {}, note.shape === 'verse' ? icon('book', 15) : note.shape === 'moment' ? videoTimestamp(note.seconds) : '“'),
    h('span.copy', {}, h('span.serif', {}, marked(note.text || note.quote || note.title, result.text)),
      h('span.meta', { text: `${note.shape === 'verse' ? `Your note on ${note.reference}` : note.shape === 'moment' ? `Your note at ${videoTimestamp(note.seconds)}` : note.quote ? 'Your note on a passage' : 'Your note on a page'} · ${HOMES[note.home].label}` })));
  return [h('div.view', {},
    h('div.chips', {}, pick('all', 'All'), pick('scripture', 'Scripture'), pick('notes', `Notes${result ? ` · ${result.notes.length}` : ''}`), pick('words', 'Words'), pick('feasy', 'Feasy')),
    seek.query && !result ? status('Seeking…') : null,
    result?.passage && show('scripture') ? h('section.section', {}, h('h2.label', { text: 'Scripture' }),
      h('article.card.paper', {}, h('span.label', { text: `${result.passage.reference} · WEB`, style: 'color:var(--ink-3)' }),
        h('p.verse-text', {}, result.passage.verses.slice(0, 40).map(verse => [h('sup', { text: verse.verse }), `${verse.text} `])),
        h('div.chips', {},
          h('button.btn.small', { type: 'button', text: 'Note on this verse', onclick: () => startNote({ reference: result.passage.reference, verseText: result.passage.verses.map(v => v.text).join(' '), prefer: 'verse' }) }),
          h('button.btn.small.ghost', { type: 'button', text: 'Read on Feason ↗', onclick: () => feason(result.passage.href) }),
          h('button.btn.small.ghost', { type: 'button', text: 'Memorize', onclick: async event => { const card = await guard(() => send('feason:practice-add', { card: memorizeCard(result.passage) })); if (card) event.target.textContent = 'In your queue ✓'; } }),
          ...[false, true].map(audio => h('button.btn.small.ghost', { type: 'button', text: audio ? 'Download text + narration' : 'Keep text offline', onclick: async event => { event.target.disabled = true; const saved = await guard(() => send('feason:download', { reference: result.passage.reference, audio })); if (saved) event.target.textContent = 'Kept offline ✓'; event.target.disabled = false; } })),
          h('button.btn.small.ghost', { type: 'button', text: 'Saved offline chapters', onclick: openDownloads })))) : null,
    result?.word && show('words') ? h('button.card.word', { type: 'button', onclick: () => feason(`/lexicon?q=${encodeURIComponent(result.word.strongs || result.word.lemma)}`) },
      h('span.lemma', { text: result.word.lemma }), h('span', { style: 'display:flex;flex-direction:column;gap:3px;min-width:0' }, h('strong', { text: `${result.word.transliteration || ''} · ${result.word.strongs || ''}`, style: 'font-size:13px' }), h('span.gloss', { text: result.word.gloss || '' })), h('span.label', { text: 'Word' })) : null,
    result && show('notes') ? h('section.section', { style: 'gap:0' }, h('h2.label', { text: `In your notes · ${result.notes.length}` }),
      result.notes.length ? result.notes.slice(0, 30).map(noteRow) : h('p.meta', { text: 'Nothing you wrote matches yet.', style: 'padding:10px 0' })) : null,
    result && show('notes') ? (seek.sealed ? h('section.section', {}, h('h2.label', { text: `In your journal · ${seek.sealed.length}` }), seek.sealed.map(entry => h('div.card.dark', {}, h('strong', { text: entry.title }), h('p.serif', { text: entry.body.slice(0, 220) }))))
      : h('div.sealed-bar', {}, icon('lock', 13, 2.2), h('span', { text: 'Your journal is sealed.' }), h('button.btn.small', { type: 'button', text: 'Unlock to seek', onclick: unlock }))) : null,
    show('feasy') || seek.ask ? feasyBlock() : null,
    status(state.status, true)),
  h('footer.foot.try', {}, h('span', { text: 'Try' }), ['John 15:5', 'agape', '? why do we suffer'].map(example => h('button', { type: 'button', text: example, onclick: () => runSeek(example) })))];
}

function memorizeCard(passage) {
  const book = state.books.find(entry => entry.number === passage.anchor.book);
  return { ref_book_slug: book?.slug, ref_chapter: passage.anchor.chapter, ref_verse_start: passage.verses[0].verse, ref_verse_end: passage.verses.at(-1).verse, text: passage.verses.map(verse => verse.text).join(' ').slice(0, 8000), translation: 'WEB' };
}

// ---------- Ponder ----------

function ponderView() {
  if (!state.book) return h('div.view', {}, status('Gathering your words…'));
  const waiting = ponderWaiting(), done = state.ponder.date === today() ? state.ponder.done.length : 0, total = Math.min(3, done + waiting.length);
  const entry = waiting[0], next = waiting[1];
  const foot = h('footer.ponder-foot', {}, h('em', { text: 'Three for today. That is enough.' }), h('a', { text: 'Close the day in your journal →', onclick: () => go('journal', { journalStep: 'choose', carried: [] }) }));
  const head = h('div.ponder-head', {}, h('div', { style: 'display:flex;flex-direction:column;gap:4px' }, h('h1', { text: 'Ponder' }), h('span.verse', { text: '“…pondering them in her heart.”' })),
    h('span.pips', { role: 'img', 'aria-label': `${done} of ${total} for today` }, Array.from({ length: Math.max(total, 1) }, (_, index) => h(`span${index < done ? '.done' : ''}`))));
  if (!entry) return h('div.view', {}, head, h('p.serif', { text: done ? 'That is enough for today.' : 'Nothing is waiting. Write a note, or add a verse to memorize, and it will come back here.', style: 'font-size:19px;color:#d8d1c3' }), foot);
  return h('div.view', {}, head, entry.type === 'recall' ? recallCard(entry) : resurfaceCard(entry, true), next && next.type !== 'recall' ? h('div', { style: 'margin:0 10px;opacity:.94' }, resurfaceCard(next, false)) : null, status(state.status), foot);
}

function recallCard(entry) {
  const card = entry.card, preview = gradePreview(card);
  const attempt = h('textarea', { maxLength: 8000, placeholder: 'Write what you remember…', 'aria-label': 'Your words' });
  const reveal = h('div'), gradeMessage = status('');
  let grading = false;
  const grade = async value => {
    if (grading) return; grading = true;
    reveal.querySelectorAll('button').forEach(button => { button.disabled = true; });
    const saved = await guard(() => send('feason:practice-grade', { id: card.id, grade: value }), text => { state.status = /403|origin|forbidden/i.test(text) ? 'Feason could not record this review from Chrome. Your queue is unchanged.' : text; });
    if (!saved) { gradeMessage.textContent = state.status || 'Could not record this review. Try again.'; grading = false; reveal.querySelectorAll('button').forEach(button => { button.disabled = false; }); return; }
    state.book.due = state.book.due.filter(due => due.id !== card.id);
    await ponderDone(entry.id);
  };
  const show = () => replace(reveal, h('div.rule'), h('span.mini', { text: card.translation === 'WEB' ? 'WORLD ENGLISH BIBLE' : String(card.translation || 'SCRIPTURE').toUpperCase() }),
    h('p.scripture', {}, recallGaps(attempt.value, card.text).map(part => part.missed ? h('span.missed', { text: part.text }) : part.text)),
    attempt.value.trim() ? h('span.mini', { text: checkRecall(attempt.value, card.text).exact ? 'WORD FOR WORD' : 'THE DOTTED WORDS ARE THE ONES TO RETURN TO' }) : null,
    h('div.grades', {}, ['again', 'hard', 'good', 'easy'].map(value => h(`button${value === 'good' ? '.good' : ''}`, { type: 'button', onclick: () => grade(value) }, value[0].toUpperCase() + value.slice(1), h('small', { text: preview[value] })))));
  return h('article.recall', {}, h('span.label', { text: `Recall · memorizing since ${new Date(card.created_at).toLocaleDateString([], { month: 'long' })}` }), h('h2', { text: card.ref_label || 'A verse' }),
    h('span.mini', { text: 'YOUR WORDS' }), attempt, reveal.childNodes.length ? null : h('button.btn.primary', { type: 'button', text: 'Reveal', onclick: event => { event.target.remove(); show(); } }), reveal, gradeMessage);
}

function resurfaceCard(entry, active) {
  const note = entry.note, line = h('textarea.field', { rows: 2, hidden: true, maxLength: 5000, 'aria-label': 'Add a line', style: 'font-size:16px' });
  const add = async () => {
    if (line.hidden) { line.hidden = false; line.focus(); return; }
    const saved = await guard(() => send('feason:note-line', { note: { home: note.home, sourceId: note.sourceId, text: note.text, raw: note.raw }, line: line.value }));
    if (saved) { state.book = null; await ponderDone(entry.id); void loadBook(); }
  };
  return h('article.resurface', {},
    h('span.label', { text: `${active ? '' : 'Next · '}${entry.type === 'kept' ? 'A page you kept without a word' : `Your note from ${relativeDay(note.at).replace(/^in /, '')}`}` }),
    h('p.serif', { text: note.text || note.quote || note.title, style: 'font-size:18px;line-height:1.4' }),
    h('span.meta', { text: entry.type === 'kept' ? `${hostOf(note.url)} · why did it matter?` : `Written on ${note.reference || note.title || hostOf(note.url) || 'its own'} · still true?` }),
    active ? [line, h('div.chips', {},
      h('button.btn.small', { type: 'button', text: entry.type === 'kept' ? 'Add yours' : 'Add a line', onclick: add }),
      h('button.btn.small.ghost', { type: 'button', text: 'Write in journal', onclick: () => go('journal', { carried: [{ text: note.text || note.quote }], journalStep: journalSecret ? 'write' : 'unlock' }) }),
      h('button.btn.small.ghost', { type: 'button', text: 'Let go', onclick: () => ponderDone(entry.id, note.id) }))] : null);
}

// ---------- Journal (sealed) and Inner Mappings (this browser) ----------

function journalView() {
  const step = state.journalStep || 'choose', message = status(state.status, true);
  const back = h('button.back', { type: 'button', text: '← Notebook', onclick: () => open(surface === 'tab' ? 'notebook' : 'notebook') });
  if (step === 'choose') {
    const todays = (state.book?.notes || []).filter(note => String(note.at || '').slice(0, 10) === today() && note.text);
    const chosen = new Set(todays.map(note => note.id));
    const button = h('button.btn.tall.wide', { type: 'button', onclick: () => go('journal', { carried: todays.filter(note => chosen.has(note.id)), journalStep: journalSecret ? 'write' : 'unlock' }) });
    const label = () => { button.textContent = chosen.size ? `Carry ${chosen.size} note${chosen.size === 1 ? '' : 's'} into your journal` : 'Write in your journal'; };
    label();
    if (!state.book) void loadBook();
    return [h('header.sub-head', {}, back, h('h1', { text: 'Today' }), h('span')),
      h('div.view', {}, h('p.meta', { text: `${new Date().toLocaleDateString([], { weekday: 'long' })} · ${todays.length} notes` }),
        h('div.day-list', {}, todays.map(note => h('label', {}, h('input', { type: 'checkbox', checked: true, onchange: event => { if (event.target.checked) chosen.add(note.id); else chosen.delete(note.id); label(); } }),
          h('span', {}, h('p.note-text', { text: note.text }), h('span.meta', { text: `${clockTime(note.at)} · ${cardLabel(note).toLowerCase()}${note.url ? ` · ${hostOf(note.url)}` : ''}` }))))),
        todays.length ? null : h('p.empty', { text: 'Nothing written today yet. You can still write an entry.' }),
        button, h('p.meta', { text: 'They stay in your notebook too.', style: 'text-align:center' }))];
  }
  if (step === 'unlock') {
    const secret = h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Your journal passphrase' });
    const hint = h('p', { text: 'Your journal is locked on this device. Unlock it once to write here.' });
    guard(() => send('feason:journal-key')).then(key => { if (!key) return; secret.placeholder = key.hasPassword ? 'Your Feason password' : 'Your journal passphrase'; if (!key.hasPassword && !key.hasPassphrase) hint.textContent = 'Set your journal passphrase on feason.com first, then unlock it here.'; });
    const unlock = async event => {
      event.preventDefault();
      const result = await guard(() => send('feason:journal-verify', { secret: secret.value }), text => { message.textContent = text; });
      if (!result) return;
      if (!result.valid) { message.textContent = 'That did not unlock your journal.'; return; }
      journalSecret = secret.value;
      if (state.afterUnlock === 'seek') { state.afterUnlock = null; return go('seek'); }
      go('journal', { journalStep: 'write' });
    };
    return [h('header.sub-head', {}, back, h('h1', { text: 'Journal' }), h('span')),
      h('div.view', {}, h('form.sealed-room', { onsubmit: unlock }, h('span.label', { text: 'Discernment · Journal' }), h('h2', { text: 'Enter Your Sacred Space' }), hint, secret,
        h('button.btn.tall', { type: 'submit', text: 'Unlock' }),
        h('p', { text: 'Checked by Feason the same way as on the web. Held in memory while this panel is open; never written to disk.' }),
        h('a', { text: 'Or open the Journal on feason.com →', onclick: () => feason('/journal') }), message))];
  }
  const title = h('input', { maxLength: 200, placeholder: 'Title (optional)', 'aria-label': 'Title' });
  const body = h('textarea', { maxLength: 50000, 'aria-label': 'Entry', placeholder: 'Write…' });
  const save = async event => {
    event.preventDefault();
    try {
      const generation = epoch;
      const entry = await sealEntry(journalSecret, title.value, `${carriedBody(state.carried)}${body.value}`);
      if (generation !== epoch) return;
      const saved = await guard(() => send('feason:journal-save', { entry }), text => { message.textContent = text; });
      if (saved) { state.carried = []; await open('notebook'); state.status = 'Sealed in your journal.'; render(); }
    } catch (error) { message.textContent = error.message; }
  };
  setTimeout(() => body.focus(), 0);
  return [h('header.sub-head', {}, h('button.back', { type: 'button', text: 'Cancel', onclick: () => open('notebook') }), h('h1', { text: 'New entry' }), h('span')),
    h('div.view', {}, h('form.sealed-room', { onsubmit: save }, h('span.label', { text: new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }) }), title,
      state.carried.length ? h('div.carried', {}, h('span.label', { text: `Carried from your notes · ${state.carried.length}` }), state.carried.map(note => h('span', { text: note.text.slice(0, 140) }))) : null,
      body, h('button.btn.tall', { type: 'submit', text: 'Save sealed' }),
      h('p', { text: 'Encrypted before it leaves this browser. Nothing is saved until you press Save, so no draft sits in plain text. Feasy and your feed cannot read it.' }), message))];
}

function mappingView() {
  const generation = epoch, binding = getAccountBinding();
  const draft = state.draft || { text: '', kind: 'question', context: {} };
  const title = h('input.field', { maxLength: 120, value: (draft.text.split(/(?<=[.?!])\s/).at(-1) || '').slice(0, 120), style: 'font:500 17px var(--display)', 'aria-label': 'Point title' });
  const kinds = h('div.chips'), list = h('div.section'), message = status('');
  const drawKinds = () => replace(kinds, ['action', 'reflection', 'question'].map(kind => h(`button.chip.kind-${kind}`, { type: 'button', 'aria-pressed': String(draft.kind === kind), text: KIND_LABELS[kind], onclick: () => { draft.kind = kind; drawKinds(); } })));
  const drawQueue = async () => {
    const queue = await guard(() => send('feason:mapping-list', {}, binding), text => { message.textContent = text; });
    if (!queue || !startupIsCurrent(generation, binding)) return;
    replace(list, queue.length ? h('h2.label', { text: 'Temporary points to place · ' + queue.length }) : null, queue.map(point => h('div.card', {}, h('div.row', {}, kindChip(point.kind), h('strong', { text: point.title })),
      h('p.note-text', { text: point.detail }),
      h('div.chips', {}, ...[['Copy title', point.title], ['Copy detail', point.detail]].map(([label, contents]) => h('button.btn.small.ghost', { type: 'button', text: label, onclick: async () => { try { if (!await verifyStartup(generation, binding) || !startupIsCurrent(generation, binding)) return; await navigator.clipboard.writeText(contents); if (startupIsCurrent(generation, binding)) message.textContent = 'Copied. Paste into the chosen mapping yourself.'; } catch { if (startupIsCurrent(generation, binding)) message.textContent = 'Copy was unavailable. Select the text here to copy it.'; } } })),
        h('button.text-btn', { type: 'button', text: 'Placed / remove', onclick: async () => { if (await guard(() => send('feason:mapping-remove', { id: point.id }, binding))) drawQueue(); } })))));
  };
  drawKinds(); void drawQueue();
  const keep = async () => { const saved = await guard(() => send('feason:mapping-queue', { draft: { ...draft, title: title.value } }, binding), text => { message.textContent = text; }); if (saved) { message.textContent = 'Kept for your mapping.'; state.draft = null; drawQueue(); } };
  return [h('header.sub-head', {}, h('button.back', { type: 'button', text: '← Note', onclick: () => open(surface === 'tab' ? 'notebook' : 'page') }), h('h1', { text: 'Place on a mapping', style: 'font-size:21px' }), h('span')),
    h('div.view', {},
      draft.text ? h('div.card', {}, h('p.note-text', { text: draft.text }), h('span.meta', { text: 'Your note becomes the point’s detail' })) : null,
      h('label.section', {}, h('span.label', { text: 'Point title' }), title),
      h('div.section', {}, h('span.label', {}, 'As ', h('span.step', { text: '1' })), kinds),
      h('div.card.paper', {}, h('div.row', {}, h('span.label', {}, 'On ', h('span.step', { text: '2' })), h('span.push', {}, mark('mapping'))),
        h('p.meta', { text: 'Your mappings stay in feason.com’s encrypted vault in this browser, which this extension cannot open. Keep a temporary copy, then open Inner Mappings, unlock your vault there yourself, and create a point. Copy the title and detail separately and paste them into the chosen point. Nothing is transferred automatically.' })),
      h('button.btn.tall.vault-btn', { type: 'button', text: 'Keep point for my mapping', onclick: keep }),
      h('button.btn.ghost', { type: 'button', text: 'Open Inner Mappings ↗', onclick: () => feason('/challenges') }),
      message, list, h('p.meta', { text: 'Temporary browser session only. Cleared at sign-out, account change or browser restart. Clipboard is used only when you click Copy.', style: 'text-align:center' }))];
}

// ---------- Gleam ----------

async function startGleam(source = {}) {
  const generation = epoch;
  const owned = await guard(() => send('feason:surface-state'));
  if (!owned || generation !== epoch) return;
  const { session } = owned;
  const base = session.pendingGleamDraft || (source.quote || source.url ? draftFromContext({ selectionText: '', pageUrl: source.url }, { title: source.title, url: source.url }) : session.gleamDraft) || draftFromContext({}, { url: state.context.url, title: state.context.title });
  state.gleam = { clientId: crypto.randomUUID(), body: '', category: 'reflection', attribution: '', sourceUrl: '', sourceTitle: '', anchor: null, anchorLabel: '', fromNote: source.quote || '', ...base };
  if (session.pendingGleamDraft) { await guard(() => send('feason:session-clear', { key: 'pendingGleamDraft' })); await guard(() => send('feason:session-clear', { key: 'feasonPostState' })); }
  if (generation !== epoch) return;
  const fresh = Boolean(session.pendingGleamDraft || source.quote || source.url);
  state.postState = fresh ? null : session.feasonPostState || null;
  if (state.postState?.status === 'pending') state.postState = {status:'error',error:'A previous post may still be pending. Check your Gleams on Feason before posting again.'};
  if (!state.postState?.status || state.postState.status !== 'success') await guard(() => send('feason:session-save', {key:'gleamDraft',value:state.gleam}));
  if (generation === epoch && state.signedIn) go('gleam');
}

function gleamView() {
  const draft = state.gleam, post = state.postState;
  if (post?.status === 'success') return h('section.success', {}, h('p.label', { text: 'Shared with the fellowship', style: 'color:var(--eyebrow)' }), h('h1', { text: categoryDetails(post.category).blessing }), h('p.serif', { text: 'A little light, carried further.', style: 'font-size:18px' }),
    h('button.gleam-post', { type: 'button', text: 'View your Gleam', style: 'padding:0 28px', onclick: () => feason(`/gleams/${post.id}`) }),
    h('button.text-btn', { type: 'button', text: 'Back to your page', onclick: async () => { await guard(() => send('feason:session-clear', { key: 'feasonPostState' })); state.postState = null; open(surface === 'tab' ? 'notebook' : 'page'); } }));
  const body = h('textarea', { id: 'gleamBody', value: draft.body, placeholder: categoryDetails(draft.category).placeholder, 'aria-label': 'Gleam text' });
  const count = h('span'), message = status(post?.status === 'error' ? post.error : state.status, post?.status === 'error');
  const postButton = h('button.gleam-post', { type: 'button', text: 'Post to the fellowship' });
  const binding = getAccountBinding();
  const persist = () => guard(() => send('feason:session-save', { key: 'gleamDraft', value: { ...draft } }, binding));
  const measure = () => {
    const limit = textLimitWithSource(draft.category, publicGleamSource(draft.sourceUrl)), length = draft.body.trim().length;
    count.textContent = `${length.toLocaleString()} / ${categoryLimit(draft.category).toLocaleString()}`; count.className = length > limit ? 'over' : '';
    postButton.disabled = length > limit || (!length && !draft.sourceUrl) || post?.status === 'pending';
  };
  body.addEventListener('input', () => { draft.body = body.value; measure(); void persist(); });
  const dots = { reflection: '#8059cf', prayer: '#3fbf63', question: '#5b87e8', praise: '#d9a83c', resource: '#ef5a45', aphorism: '#93a6c0' };
  const preview = h('dialog.preview');
  const submit = async () => {
    preview.close?.(); postButton.disabled = true; message.textContent = 'Posting…';
    const generation = epoch;
    const result = await guard(() => send('feason:post', { draft }, binding), text => { message.textContent = text; });
    if (generation !== epoch || !state.signedIn) return;
    const owned = await guard(() => send('feason:surface-state'));
    if (!owned || generation !== epoch) return;
    const { feasonPostState } = owned.session;
    state.postState = feasonPostState || null; if (result?.ok) state.gleam = { ...draft, body: '' };
    render();
  };
  const showPreview = () => {
    let payload; try { payload = gleamPayload(draft); } catch (error) { message.textContent = error.message; message.classList.add('error'); return; }
    replace(preview, h('p.label', { text: `Gleam · ${categoryDetails(draft.category).label}` }), h('h2', { text: 'A little light, ready to share.' }), h('p.body', { text: payload.body }),
      draft.category === 'resource' && draft.image ? h('img.gleam-image', { src: draft.image, alt: 'Attached resource image' }) : null,
      draft.anchorLabel && payload.anchor ? h('p.meta', { text: `Anchored to ${draft.anchorLabel}` }) : null,
      h('div.actions', {}, h('button.btn', { type: 'button', text: 'Post Gleam', onclick: submit }), h('button.btn.ghost', { type: 'button', text: 'Keep writing', onclick: () => preview.close() })));
    preview.showModal();
  };
  postButton.addEventListener('click', showPreview);
  const anchorInput = h('input', { maxLength: 120, placeholder: 'Anchor a verse: John 15:5', 'aria-label': 'Anchor a verse' });
  const setAnchor = async () => { const data = await guard(() => send('feason:passage', { reference: anchorInput.value }), text => { message.textContent = text; }); if (data) { draft.anchor = data.anchor; draft.anchorLabel = `${data.reference.replace(/[-–].*$/, '')}`; await persist(); render(); } };
  anchorInput.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void setAnchor(); } });
  measure(); setTimeout(() => body.focus(), 0);
  return [
    h('header.gleam-head', {}, h('button.back', { type: 'button', text: 'Cancel', onclick: () => open(surface === 'tab' ? 'notebook' : 'page') }), h('h1', { text: 'New Gleam' }), h('button.preview', { type: 'button', text: 'Preview', onclick: showPreview })),
    h('div.gleam-kinds', { role: 'group', 'aria-label': 'Gleam kind' }, CATEGORIES.map(category => h('button', { type: 'button', 'aria-pressed': String(draft.category === category.key), onclick: () => { draft.category = category.key; if (category.key !== 'resource') draft.image = ''; void persist(); render(); } }, h('i', { style: `background:${dots[category.key]}` }), category.label))),
    h('section.gleam-card', { 'aria-label': 'Write your Gleam' },
      draft.fromNote || draft.sourceUrl ? h('div.gleam-from', {},
        h('div.row', {}, h('span.label', { text: draft.fromNote ? 'From your note' : 'Attached page' }), h('button.icon-btn', { type: 'button', 'aria-label': 'Remove attachment', onclick: () => { draft.fromNote = ''; draft.sourceUrl = ''; draft.sourceTitle = ''; void persist(); render(); } }, icon('close', 12, 2.2))),
        draft.fromNote ? h('p', { text: `“${draft.fromNote.slice(0, 240)}”` }) : null,
        h('small', { text: draft.sourceUrl ? `${publicGleamSource(draft.sourceUrl)} · your private note stays private` : 'Your private note stays private' })) : null,
      body,
      draft.category === 'resource' ? h('div.section', {}, draft.image ? [h('img.gleam-image', { src: draft.image, alt: 'Attached resource image' }), h('button.text-btn', { type: 'button', text: 'Remove image', onclick: () => { draft.image = ''; void persist(); render(); } })] : h('label', {}, 'Attach a resource image (optional)', h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', onchange: async event => {
        const file = event.target.files?.[0], generation = epoch;
        if (!file || file.size > 5 * 1024 * 1024) { message.textContent = 'Use a JPEG, PNG, WebP or GIF up to 5 MB.'; return; }
        try {
          const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
          if (!imageData(data)) throw new Error('Unsupported image');
          if (generation !== epoch) return;
          draft.image = data; await persist(); render();
        } catch { message.textContent = 'Could not read this image. Choose another.'; }
      } })), h('p.meta', { text: 'The image uploads only when you explicitly post.' })) : null,
      draft.category === 'aphorism' ? h('label.gleam-attribution', {}, 'WHOSE WORDS —', h('input', { maxLength: 80, value: draft.attribution || '', placeholder: 'leave blank if your own', oninput: event => { draft.attribution = event.target.value; void persist(); } })) : null,
      h('div.gleam-anchor', {}, draft.anchor ? [h('span.pill', {}, icon('anchor', 13, 1.8), `Anchored to ${draft.anchorLabel}`), h('button.text-btn', { type: 'button', text: 'Remove', onclick: () => { draft.anchor = null; draft.anchorLabel = ''; void persist(); render(); } })] : anchorInput),
      h('div.rule')),
    h('div.gleam-meta', {}, count, h('span', { text: 'Only shared when you post.' })),
    h('div.gleam-foot', {}, message, postButton, h('span', { text: 'Notes are never posted on their own.' })), preview,
  ];
}

function talkTimeline(timeline, notes) {
  const marks = notes.filter(note => Number.isInteger(note.seconds) && note.seconds >= 0);
  const duration = timeline?.duration;
  return h('section.card', {}, h('h2.label', { text: 'Talk timeline' }),
    h('p.meta', { text: duration ? `Current moment ${videoTimestamp(timeline.seconds)} · ${videoTimestamp(duration)} total` : 'Saved timestamps · open and invoke Feason on the talk for a live timeline.' }),
    duration ? h('div.timeline', { role: 'img', 'aria-label': 'Distribution of saved moments' }, marks.filter(note => note.seconds <= duration).map(note => h('span.timeline-mark', { style: `left:${100 * note.seconds / duration}%` }))) : null,
    h('div.chips', {}, marks.map(note => h('button.chip', { type: 'button', text: videoTimestamp(note.seconds), title: note.text.slice(0, 100), onclick: () => send('feason:seek-video', { seconds: note.seconds, videoId: youtubeId(note.url) }).catch(() => { const href = sourceHref({ url: note.url, mediaSeconds: note.seconds }); if (href) openUrl(href); }) }))));
}
async function openDownloads() {
  const downloads = await guard(() => send('feason:downloads'));
  if (downloads) go('downloads', { downloads, offlinePassage: null });
}
function downloadsView() {
  const controls = h('div.section'), message = status('');
  const items = state.downloads || [];
  const read = async item => {
    const chapter = await guard(() => send('feason:offline-passage', { reference: item.reference }), text => { message.textContent = text; });
    if (chapter) replace(controls, h('h2.display', { text: chapter.reference }), h('p.verse-text', {}, chapter.verses.map(v => [h('sup', { text: v.verse }), v.text + ' '])));
  };
  const play = async item => {
    stopAudio();
    try {
      if (!item.audio || !/^\d{1,3}-\d{1,3}$/.test(item.key)) throw new Error('No downloaded narration.');
      const cache = await caches.open(CACHE_NAME);
      const response = await cache.match(`${FEASON_ORIGIN}/api/extension/audio?book=${item.book}&chapter=${item.chapter}`);
      if (!response) throw new Error('Downloaded recording is missing.');
      const blob = await response.blob();
      if (state.view !== 'downloads') return;
      audioUrl = URL.createObjectURL(blob);
      const audio = h('audio', { controls: true, src: audioUrl, preload: 'metadata', 'aria-label': item.reference + ' offline narration' });
      replace(controls, h('h2.display', { text: item.reference }), audio,
        h('label', {}, 'Speed ', h('select', { onchange: e => { audio.playbackRate = Number(e.target.value); } }, [0.75,1,1.25,1.5,2].map(rate => h('option', { value: rate, selected: rate === 1, text: rate + '×' })))));
    } catch (error) { message.textContent = error.message; }
  };
  return h('div.view', {}, h('button.back', { type: 'button', text: '← Back', onclick: () => open(surface === 'tab' ? 'notebook' : 'page') }),
    h('h1.display', { text: 'Offline chapters' }), h('p.meta', { text: 'Public WEB chapter text and available Feason chapter narration. No private account notes are downloaded. Playback uses only the saved recording.' }),
    items.length ? items.map(item => h('article.card', {}, h('h2', { text: item.reference }), h('span.meta', { text: `${(item.bytes / 1048576).toFixed(1)} MB · ${item.audio ? 'text + narration' : 'text only'}` }),
      h('div.chips', {}, h('button.btn.small', { type: 'button', text: 'Read offline', onclick: () => { stopAudio(); read(item); } }), item.audio ? h('button.btn.small', { type: 'button', text: 'Listen offline', onclick: () => play(item) }) : null,
        h('button.btn.small.ghost', { type: 'button', text: 'Remove download', onclick: async () => { stopAudio(); if (await guard(() => send('feason:download-remove', { key: item.key }))) openDownloads(); } })))) : h('p.empty', { text: 'No saved chapters yet. Search Scripture while connected to download one.' }), controls, message);
}
function exportView() {
  const generation = epoch, binding = getAccountBinding();
  const notes = state.exportNotes || [];
  const include = h('input', { type: 'checkbox' }), discussion = h('input', { type: 'checkbox' });
  const preview = h('pre.export-preview');
  const build = () => studyMarkdown(notes.map(note => ({ kind: note.raw?.kind || 'page', title: note.title || note.reference || 'Saved note', url: note.url ? sourceHref({ url: note.url, mediaSeconds: note.seconds }) : '', reference: note.reference, quote: note.quote, note: note.text })), include.checked, discussion.checked);
  const refresh = () => { if (startupIsCurrent(generation, binding)) preview.textContent = build(); };
  include.addEventListener('change', refresh); discussion.addEventListener('change', refresh); refresh();
  return h('div.view.export-view', {}, h('button.back.no-print', { type: 'button', text: '← Notebook', onclick: () => go('notebook') }),
    h('h1.display.no-print', { text: 'Export study sheet' }), h('p.meta.no-print', { text: 'Preview the selected notes. Private note text is excluded unless you choose to include it. Journal and mappings are never exported here.' }),
    h('label.check.no-print', {}, include, 'Include my private note text'), h('label.check.no-print', {}, discussion, 'Add discussion prompts'),
    h('div.chips.no-print', {}, h('button.btn', { type: 'button', text: 'Download Markdown', onclick: async () => {
      if (!await verifyStartup(generation, binding) || !startupIsCurrent(generation, binding)) return;
      const url = URL.createObjectURL(new Blob([build()], { type: 'text/markdown;charset=utf-8' }));
      const anchor = h('a', { href: url, download: 'feason-study-sheet.md' }); document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    } }), h('button.btn.ghost', { type: 'button', text: 'Print / Save PDF', onclick: async () => { if (await verifyStartup(generation, binding) && startupIsCurrent(generation, binding)) window.print(); } })), preview);
}

// ---------- Settings ----------

function settingsView() {
  return h('div.view', {},
    h('div.section-head', {}, h('h1.display', { text: 'Feason for Chrome', style: 'font-size:30px' }), h('button.back', { type: 'button', text: 'Done', onclick: () => open(surface === 'tab' ? 'notebook' : 'page') })),
    h('div.card', {}, h('p.label', { text: 'How you get in' }),
      [['Click Feason', 'A note, ready to type'], ['Select any text', 'Note · Ask Feasy · Gleam, once Feason is open on that page'], ['Open the panel', 'This page · Notebook · Rooms · Ponder'], ['feason ⇥ in the address bar', 'Seek a verse, a word, a note']].map(([key, text]) => h('div.row', {}, h('span.key', { text: key }), h('span.meta', { text })))),
    h('div.card', {}, h('p.label', { text: 'Three honest marks' }),
      h('div.row', {}, mark('library'), h('span.meta', { text: 'Saved to your Feason account, private.' })), h('div.row', {}, mark('journal'), h('span.meta', { text: 'Encrypted in this browser before it is saved.' })), h('div.row', {}, mark('mapping'), h('span.meta', { text: 'Stays in this browser. No sync.' }))),
    h('button.btn.ghost', { type: 'button', text: 'Saved offline chapters', onclick: openDownloads }),
    h('button.btn.ghost', { type: 'button', text: 'Change keyboard shortcuts', onclick: () => openUrl('chrome://extensions/shortcuts') }),
    h('button.btn.ghost', { type: 'button', text: 'Share a Gleam', onclick: () => startGleam() }),
    h('button.btn.ghost', { type: 'button', text: 'Sign out', onclick: async () => { journalSecret = ''; await guard(() => send('feason:sign-out')); state.book = null; } }));
}

// ---------- Routes from the worker (menus, shortcuts, the pen, the address bar) ----------

async function applyRoute(route) {
  if (!route || route.nonce === lastNonce) return;
  lastNonce = route.nonce;
  const generation = epoch;
  await guard(() => send('feason:session-clear', { key: 'feasonSelection' }));
  if (generation !== epoch || !state.signedIn) return;
  if (route.view === 'write') {
    if (route.draft) { state.draft = route.draft; return go('write'); }
    return startNote({ url: route.url || state.context.url, title: route.title || state.context.title, quote: route.quote || '', locator: route.locator || null, mediaSeconds: route.mediaSeconds ?? null, reference: route.reference || '', prefer: route.prefer });
  }
  if (route.view === 'gleam') return startGleam(route.quote ? { quote: route.quote, url: route.url, title: route.title } : {});
  if (route.view === 'seek') {
    if (route.ask) return go('seek', { seek: { query: '', scope: 'feasy', result: null, sealed: null, ask: true, selection: route.text || '' } });
    await runSeek(route.query);
    if (generation !== epoch) return;
    if (route.memorize && state.seek.result?.passage) await guard(() => send('feason:practice-add', { card: memorizeCard(state.seek.result.passage) })).then(card => { if (card) { state.status = `${state.seek.result.passage.reference} is in your memory queue.`; render(); } });
    return undefined;
  }
  return open(route.view === 'page' && surface === 'tab' ? 'notebook' : route.view || 'page');
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.feasonAuthToken) {
    epoch++; setAccountBinding(null); stopAudio(); journalSecret = '';
    Object.assign(state, { signedIn: false, view: surface === 'popup' ? 'quick' : surface === 'tab' ? 'notebook' : 'page', context: { url: '', title: '', quote: '', references: [], themes: [] }, here: { notes: [], video: '' }, book: null, room: null, rooms: [], draft: null, seek: { query: '', scope: 'all', result: null, sealed: null }, chat: null, ponder: { date: '', done: [], dismissed: [] }, opened: null, carried: [], gleam: null, postState: null, exportNotes: [], secondaryRetry: null, status: '' });
    render(); if (changes.feasonAuthToken.newValue) void start();
  }
  if (area !== 'session' || !state.signedIn) return;
  const owned = entry => entry?.credential === getAccountBinding()?.credential ? entry.value : undefined;
  const selection = owned(changes.feasonSelection?.newValue);
  if (selection && surface !== 'popup') void applyRoute(selection);
  if (changes.feasonChatState) { state.chat = owned(changes.feasonChatState.newValue) || null; if (state.view === 'seek') render(); }
  if (changes.feasonPostState?.newValue && state.view === 'gleam') { state.postState = owned(changes.feasonPostState.newValue) || null; render(); }
});

document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && surface !== 'popup') { event.preventDefault(); document.getElementById('seekInput')?.focus(); }
});
chrome.tabs?.onActivated?.addListener(() => { if (surface === 'sidepanel' && state.view === 'page') void loadPage(); });
chrome.tabs?.onUpdated?.addListener((id, change, tab) => { if (surface === 'sidepanel' && state.view === 'page' && change.status === 'complete' && tab.active) void loadPage(); });

// Check again *after* every asynchronous credential digest or response, not
// just before the await. A prior startup cannot paint data into a newer one.
function startupIsCurrent(generation, binding) {
  const active = getAccountBinding();
  if (!binding) return false;
  return generation === epoch && active?.credential === binding.credential && active?.owner === binding.owner;
}
async function verifyStartup(generation, binding, requireActiveBinding = true) {
  const { feasonAuthToken } = await chrome.storage.local.get('feasonAuthToken');
  const digest = await credentialBinding(feasonAuthToken);
  return digest === binding.credential && generation === epoch && (!requireActiveBinding || startupIsCurrent(generation, binding));
}
async function start() {
  const generation = epoch;
  const binding = await guard(() => send('feason:account'));
  if (!binding || generation !== epoch) return;
  if (!await verifyStartup(generation, binding, false) || generation !== epoch) return;
  setAccountBinding(binding);
  const owned = await guard(() => send('feason:surface-state', {}, binding));
  if (!owned || !startupIsCurrent(generation, binding)) return;
  const { session, local } = owned;
  const books = await fetch(chrome.runtime.getURL('books.json')).then(response => response.json()).catch(() => []);
  if (!startupIsCurrent(generation, binding)) return;
  // Popup context is collected only for this initiating binding. Even if
  // the service worker succeeds, another account may have reset this UI
  // while Chrome was returning the context.
  const context = surface === 'popup'
    ? await send('feason:context', { read: true }, binding).catch(() => ({})) : null;
  if (!startupIsCurrent(generation, binding)) return;
  if (!await verifyStartup(generation, binding) || !startupIsCurrent(generation, binding)) return;
  state.books = books;
  state.ponder = { date: '', done: [], dismissed: [], ...(local.feasonPonder || {}) };
  state.rooms = Array.isArray(local.feasonRooms) ? local.feasonRooms : [];
  state.chat = session.feasonChatState || null;
  state.signedIn = true;
  if (surface === 'popup') { state.context = { ...state.context, ...context }; state.draft = null; return render(); }
  if (session.feasonSelection) return applyRoute(session.feasonSelection);
  return open(state.view);
}

(async () => {
  const generation = epoch;
  const { feasonAuthToken } = await chrome.storage.local.get('feasonAuthToken');
  if (generation !== epoch) return;
  render();
  if (feasonAuthToken) await start();
})().catch(() => { state.status = 'Couldn’t open Feason. Reload the extension and try again.'; render(); });
