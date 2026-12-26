import { FEASON_ORIGIN, contextSource, draftFromContext, errorMessage, gleamPayload, studyQuestion, feasyEventLines, imageData } from './shared.mjs';
import { createOfflineLibrary, libraryPayload, pageSnapshot, findPageReferences, sourcePageUrl, omniboxDestination, escapeSuggestion } from './library.mjs';
import { authTokenFromCallback, extensionIdFromRedirect } from './auth.mjs';
import { notePayload, fromLibrary, fromScripture, fromLecture, youtubeId, classifySeek, parseReference, mappingPoint, sortNotes } from './notes.mjs';
import { pagePen } from './pen.mjs';

const APP_PAGE = 'app.html';
const PANEL_PAGE = 'app.html?surface=sidepanel';
const TAB_PAGE = 'app.html?surface=tab';

let signingIn;
let posting;
let chatting;
let chatController;
let authGeneration = 0;
let verifiedToken = '', verifiedOwner = '', identityRequest;

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.feasonAuthToken?.oldValue && changes.feasonAuthToken.newValue !== changes.feasonAuthToken.oldValue) {
    authGeneration++; chatController?.abort();
    void chrome.storage.session.remove(['feasonSelection', 'feasonChatState', 'studyExport', 'feasonMappingQueue']);
    void chrome.storage.local.remove('feasonPlayback');
  }
});

async function api(path, options = {}, publicRead = false, expectedToken = null) {
  const { feasonAuthToken: token } = await chrome.storage.local.get('feasonAuthToken');
  if (expectedToken && token !== expectedToken) throw new Error('Your account changed. Reopen Feason to continue.');
  if (!token && !publicRead) throw Object.assign(new Error(errorMessage(401)), { status: 401 });
  if (!publicRead) await ensureAccount(token);
  const response = await fetch(`${FEASON_ORIGIN}${path}`, {
    ...options, credentials: 'omit', signal: options.signal || AbortSignal.timeout(25_000),
    headers: { ...(!publicRead ? { Authorization: `Bearer ${token}` } : {}), ...options.headers },
  });
  if (!publicRead && (await chrome.storage.local.get('feasonAuthToken')).feasonAuthToken !== token) throw new Error('Your account changed. Reopen Feason to continue.');
  if (!response.ok) {
    if (response.status === 401) await expireCredential(token);
    const payload = await response.json().catch(() => null);
    throw Object.assign(new Error(errorMessage(response.status, payload)), { status: response.status, code: payload?.code, payload });
  }
  return response;
}

async function accountOwner(token) {
  if (token === verifiedToken && verifiedOwner) return verifiedOwner;
  if (identityRequest?.token === token) return identityRequest.promise;
  const promise = (async () => {
    const response = await fetch(`${FEASON_ORIGIN}/api/extension/account`, {
      credentials: 'omit', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Object.assign(new Error(response.status === 401 ? errorMessage(401) : 'Could not verify your Feason account. Please try again.'), { status: response.status });
    const data = await response.json();
    if (typeof data.id !== 'string' || !data.id || data.id.length > 128) throw new Error('Could not verify your Feason account.');
    verifiedToken = token; verifiedOwner = data.id;
    return data.id;
  })();
  identityRequest = { token, promise };
  try { return await promise; } finally { if (identityRequest?.promise === promise) identityRequest = undefined; }
}
async function ensureAccount(token) {
  let owner;
  try { owner = await accountOwner(token); }
  catch (error) { if (error.status === 401) await expireCredential(token); throw error; }
  const current = await chrome.storage.local.get(['feasonAuthToken', 'feasonDraftOwner']);
  if (current.feasonAuthToken !== token) throw new Error('Your account changed. Reopen Feason to continue.');
  if (current.feasonDraftOwner && current.feasonDraftOwner !== owner) {
    await chrome.storage.session.remove(privateSessionKeys);
    await chrome.storage.local.remove(['feasonMappingQueue', 'feasonPonder', 'feasonRooms', 'feasyPermission', 'feasonPlayback']);
    await chrome.storage.session.set({ feasonAccountReset: Date.now() });
  }
  await chrome.storage.local.set({ feasonDraftOwner: owner });
  return owner;
}
async function expireCredential(token) {
  const current = await chrome.storage.local.get(['feasonAuthToken', 'feasonDraftOwner']);
  if (current.feasonAuthToken !== token) return;
  // Opaque JWE credentials cannot be decoded in the browser. Fail closed for
  // a legacy credential whose owner was never verified by the account endpoint.
  if (!current.feasonDraftOwner) await chrome.storage.local.set({ feasonDraftOwner: 'unverified-previous-account' });
  await chrome.storage.local.remove('feasonAuthToken');
}
const privateSessionKeys = ['gleamDraft', 'pendingGleamDraft', 'feasonPostState', 'feasonAuthState', 'feasonChatState', 'feasonSelection', 'companionDraft', 'libraryDraft', 'studyExport', 'noteDraft', 'feasonSeek', 'feasonMappingQueue'];

async function jsonApi(path, options = {}, publicRead = false, expectedToken = null) {
  return (await api(path, options, publicRead, expectedToken)).json();
}

const offline = createOfflineLibrary(path => api(path, {}, true));
async function passage(reference) {
  try { return await jsonApi(`/api/extension/passage?reference=${encodeURIComponent(reference)}`, {}, true); }
  catch (error) { if (error.status && error.status < 500) throw error; return offline.find(reference); }
}
async function collections() {
  const generation = authGeneration, items = [];
  let cursor = null;
  do {
    const page = await jsonApi(`/api/reading-inbox?kind=collection${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    if (generation !== authGeneration) throw new Error('Your account changed. Reopen Feason to continue.');
    items.push(...page.items); cursor = page.nextCursor;
  } while (cursor);
  return { items };
}
async function today() {
  const paths = ['/api/daily-verse', '/api/scripture/resume', '/api/memorize/summary', '/api/reading-plans', '/api/reading-plans/completions'];
  const results = await Promise.allSettled(paths.map((p, i) => jsonApi(p, {}, i === 0 || i === 3)));
  const keys = ['verse', 'resume', 'reviews', 'plans', 'progress'];
  return Object.fromEntries(results.map((r, i) => [keys[i], r.status === 'fulfilled' ? r.value : { error: r.reason?.message || 'Temporarily unavailable.' }]));
}

async function askFeasy(message) {
  const query = studyQuestion(message.question, message.selection);
  const generation = authGeneration;
  chatController = new AbortController();
  const state = { status: 'pending', query: String(message.question || '').trim().slice(0,350), text: '', passages: [], threadId: '', verification: null };
  await chrome.storage.session.set({ feasonChatState: state });
  try {
    const { feasonAuthToken } = await chrome.storage.local.get('feasonAuthToken');
    if (!feasonAuthToken) throw Object.assign(new Error(errorMessage(401)), { status: 401 });
    const owner = await ensureAccount(feasonAuthToken);
    const { feasyPermission } = await chrome.storage.local.get('feasyPermission');
    const response = await api('/api/razon/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Feason-Account': owner, ...(feasyPermission?.owner === owner ? { 'x-feasy-permission': feasyPermission.version } : {}) }, signal: AbortSignal.any([chatController.signal, AbortSignal.timeout(180_000)]),
      body: JSON.stringify({ query, ...(typeof message.threadId === 'string' && message.threadId ? { thread_id: message.threadId } : {}) }),
    }, false, feasonAuthToken);
    if (!response.body) throw new Error('Feasy did not return an answer.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', done = false;
    while (true) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value || new Uint8Array(), { stream: !chunk.done });
      const parsed = feasyEventLines(buffer, chunk.done);
      buffer = parsed.remainder;
      for (const event of parsed.events) {
        if (event.type === 'text' && typeof event.delta === 'string') state.text += event.delta;
        if (event.type === 'meta') state.threadId = typeof event.thread_id === 'string' ? event.thread_id : '';
        if (event.type === 'sources' && Array.isArray(event.passages)) state.passages = event.passages;
        if (event.type === 'verification') state.verification = event;
        if (event.type === 'done') done = true;
        if (event.type === 'error') throw new Error(typeof event.message === 'string' ? event.message : 'Feasy could not finish this answer.');
      }
      if (generation !== authGeneration) { await reader.cancel(); return { ok: false, error: 'Signed out.' }; }
      await chrome.storage.session.set({ feasonChatState: { ...state } });
      if (chunk.done) break;
    }
    if (!done || !state.text) throw new Error('Feasy’s answer was interrupted. Please try again when you are ready.');
    state.status = 'success';
    await chrome.storage.session.set({ feasonChatState: state });
    return { ok: true };
  } catch (error) {
    const consent = error.code === 'FEASY_PROVIDER_PERMISSION_REQUIRED' && typeof error.payload?.version === 'string'
      ? { needsPermission: true, version: error.payload.version.slice(0, 80), disclosure: String(error.payload.disclosure || '').slice(0, 2000) } : {};
    if (generation === authGeneration) await chrome.storage.session.set({ feasonChatState: { ...state, status: 'error', error: error.message || 'Feasy is unavailable. Try again.', ...consent } });
    return { ok: false, error: error.message || 'Feasy is unavailable. Try again.' };
  } finally { chatController = undefined; }
}

async function openComposer() {
  try {
    await chrome.action.openPopup();
  } catch {
    // openPopup is generally available from Chrome 127. Older supported
    // versions, or a window with no toolbar, use the same UI in a small window.
    await chrome.windows.create({
      url: chrome.runtime.getURL(APP_PAGE),
      type: 'popup',
      width: 408,
      height: 640,
    });
  }
}

async function signIn() {
  await chrome.storage.session.set({ feasonAuthState: { status: 'pending' } });
  try {
    const redirect = chrome.identity.getRedirectURL('feason-auth');
    const extensionId = extensionIdFromRedirect(redirect);
    if (!extensionId) throw new Error('Feason could not identify this extension.');
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const state = btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    const start = new URL('/api/auth/extension/start', FEASON_ORIGIN);
    start.searchParams.set('state', state);
    start.searchParams.set('extension_id', extensionId);

    // The worker owns the flow: opening the browser sign-in window closes a
    // toolbar popup and destroys its JavaScript context.
    const result = await chrome.identity.launchWebAuthFlow({ url: start.toString(), interactive: true });
    const token = authTokenFromCallback(result, redirect, state);
    const previous = await chrome.storage.local.get(['feasonAuthToken', 'feasonDraftOwner']);
    const owner = await accountOwner(token);
    const previousOwner = previous.feasonDraftOwner || (previous.feasonAuthToken ? await accountOwner(previous.feasonAuthToken).catch(() => 'unverified-previous-account') : null);
    if (previousOwner && owner !== previousOwner) {
      await chrome.storage.session.remove(privateSessionKeys);
      await chrome.storage.local.remove(['feasonMappingQueue', 'feasonPonder', 'feasonRooms', 'feasyPermission', 'feasonPlayback']);
      await chrome.storage.session.set({ feasonAccountReset: Date.now() });
    }
    if (owner) await chrome.storage.local.set({ feasonDraftOwner: owner });
    await chrome.storage.local.set({ feasonAuthToken: token });
    await chrome.storage.session.remove('feasonAuthState');
    try { await chrome.action.openPopup(); } catch { /* Reopen the toolbar to continue on older Chrome. */ }
    return { ok: true };
  } catch {
    const error = 'Sign-in did not finish. Your draft is saved; try signing in again.';
    await chrome.storage.session.set({ feasonAuthState: { status: 'error', error } });
    return { ok: false, error };
  }
}

async function postGleam(draft) {
  let payload;
  try {
    payload = gleamPayload(draft);
  } catch (error) {
    return { ok: false, error: error.message };
  }
  const { feasonAuthToken } = await chrome.storage.local.get('feasonAuthToken');
  if (!feasonAuthToken) return { ok: false, error: errorMessage(401), status: 401 };

  await chrome.storage.session.set({
    feasonPostState: { status: 'pending', category: payload.category, startedAt: Date.now() },
  });
  try {
    await ensureAccount(feasonAuthToken);
    if (payload.category === 'resource' && draft.image) {
      const image = imageData(draft.image);
      if (!image || image.bytes.byteLength > 5 * 1024 * 1024) throw new Error('Unsupported image');
      const form = new FormData();
      form.append('image', new Blob([image.bytes], { type: image.type }), `gleam.${image.type.split('/')[1]}`);
      const uploaded = await jsonApi('/api/gleams/upload', { method: 'POST', body: form }, false, feasonAuthToken);
      if (typeof uploaded.url !== 'string' || !uploaded.url.startsWith('https://')) throw new Error('Upload failed');
      payload.image_url = uploaded.url;
    }
    if ((await chrome.storage.local.get('feasonAuthToken')).feasonAuthToken !== feasonAuthToken) throw new Error('Your account changed.');
    const response = await fetch(`${FEASON_ORIGIN}/api/gleams`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${feasonAuthToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(25_000),
    });
    const data = await response.json().catch(() => null);
    if ((await chrome.storage.local.get('feasonAuthToken')).feasonAuthToken !== feasonAuthToken) return { ok: false, error: 'Your account changed.' };
    if (!response.ok) {
      if (response.status === 401) await expireCredential(feasonAuthToken);
      const error = errorMessage(response.status, data);
      await chrome.storage.session.set({ feasonPostState: { status: 'error', error, code: response.status } });
      return { ok: false, error, status: response.status };
    }
    if (typeof data?.id !== 'string' || !data.id) throw new Error('Incomplete response');

    // Persist the receipt before touching the draft. A closed popup must not
    // offer the same post again after Feason has accepted it.
    await chrome.storage.session.set({
      feasonPostState: { status: 'success', id: data.id, category: payload.category },
      gleamDraft: null,
    });
    return { ok: true };
  } catch (failure) {
    const code = failure?.status;
    const error = code === 401 ? errorMessage(401) : 'Couldn’t confirm your post. Open Feason to check your Gleams before posting again.';
    await chrome.storage.session.set({ feasonPostState: { status: 'error', error, ...(code ? { code } : {}) } });
    return { ok: false, error, ...(code ? { status: code } : {}) };
  }
}

let bookMetadata;
async function localBooks() {
  bookMetadata ??= fetch(chrome.runtime.getURL('books.json')).then(r => r.json()).catch(error => { bookMetadata = undefined; throw error; });
  return bookMetadata;
}
async function activePage(action, locators = [], tab = null, expectedUrl = '') {
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!Number.isInteger(tab?.id) || !sourcePageUrl(tab.url || '')) throw new Error('Open a public webpage, then choose Feason from its toolbar or right-click menu.');
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageSnapshot, args: [action, locators, expectedUrl] });
    if (!results?.[0]?.result) throw new Error('No page result');
    return { ...results[0].result, tabId: tab.id };
  } catch (error) {
    throw new Error(/shorter quotation|page changed|cannot display page highlights/i.test(error.message || '') ? error.message : 'Chrome could not read this page. Open Feason from that page’s toolbar or right-click menu and try again. Some browser pages and embedded documents cannot be scanned.');
  }
}
async function pageCommand(action) {
  const generation = authGeneration;
  const page = await activePage(action === 'capture' ? 'capture' : action === 'scan' ? 'scan' : 'source');
  if (action === 'scan') return { url: page.url, title: page.title, references: findPageReferences(page.text, await localBooks()) };
  if (action === 'restore') {
    const items = []; let cursor = null, pages = 0;
    do {
      const data = await jsonApi(`/api/reading-inbox?kind=page&source=${encodeURIComponent(sourcePageUrl(page.url))}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`);
      if (generation !== authGeneration) throw new Error('Your account changed. Choose the page again.');
      items.push(...data.items.filter(item => item.locator)); cursor = data.nextCursor;
    } while (cursor && items.length < 200 && ++pages < 10);
    if (generation !== authGeneration) throw new Error('Your account changed. Choose the page again.');
    const restored = await activePage('restore', items.slice(0, 200).map(item => item.locator), {id:page.tabId, url:page.url}, page.url);
    return { ...restored, limited: Boolean(cursor) };
  }
  return page;
}

// A page selection handed over by the pen. Only bounded text travels.
function penRoute(message, tab) {
  const page = { url: safeTabUrl(tab), title: String(tab.title || '').slice(0, 200), nonce: Date.now() };
  const quote = String(message.quote || '').slice(0, 4000);
  const locator = message.locator?.exact === quote ? { exact: quote, prefix: String(message.locator.prefix || '').slice(0, 64), suffix: String(message.locator.suffix || '').slice(0, 64) } : undefined;
  if (message.action === 'note') return { ...page, view: 'write', quote, locator, ...(Number.isInteger(message.mediaSeconds) ? { mediaSeconds: message.mediaSeconds } : {}) };
  if (message.action === 'verse') return { ...page, view: 'write', reference: String(message.reference || '').slice(0, 120), prefer: 'verse' };
  if (message.action === 'ask') return { ...page, view: 'seek', ask: true, text: quote };
  if (message.action === 'lookup') return { ...page, view: 'seek', query: String(message.reference || quote).slice(0, 200) };
  if (message.action === 'memorize') return { ...page, view: 'seek', query: String(message.reference || '').slice(0, 120), memorize: true };
  if (message.action === 'gleam') return { ...page, view: 'gleam', quote };
  return null;
}
function safeTabUrl(tab) { return sourcePageUrl(tab?.url || ''); }

// What the page offers a note: its title, the selection, a video moment, and
// the references found on the device. The page body never leaves the browser.
async function pageContext(withPen) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const context = { url: safeTabUrl(tab), title: String(tab?.title || '').slice(0, 200), quote: '', locator: null, mediaSeconds: null, references: [], themes: [], readable: false };
  if (!context.url) return context;
  try {
    const page = await activePage('capture', [], tab);
    context.quote = page.locator?.exact || ''; context.locator = page.locator; context.mediaSeconds = page.mediaSeconds; context.readable = true;
    const scan = await activePage('scan', [], tab);
    const { noticed } = await import('./notes.mjs');
    Object.assign(context, noticed(scan.text, await localBooks()));
    if (withPen) await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pagePen, args: [context.references.slice(0, 30)] }).catch(() => {});
  } catch { /* Chrome grants page access only after Feason is chosen on that page. */ }
  return context;
}

async function pagedInbox(params, limit = 150) {
  const generation = authGeneration, items = [];
  let cursor = null;
  do {
    const query = new URLSearchParams(params); if (cursor) query.set('cursor', cursor);
    const page = await jsonApi(`/api/reading-inbox?${query}`);
    if (generation !== authGeneration) throw new Error('Your account changed. Reopen Feason to continue.');
    items.push(...page.items); cursor = page.nextCursor;
  } while (cursor && items.length < limit);
  return items;
}
const settled = async (task, fallback) => { try { return await task; } catch (error) { if (error.status === 401) throw error; return fallback; } };

async function notebook() {
  const books = await localBooks();
  const [library, scripture, lectures, daily, summary] = await Promise.all([
    settled(pagedInbox({ kind: 'all' }), null),
    settled(jsonApi('/api/scripture/notes?all=1'), null),
    settled(jsonApi('/api/lecture-notes'), null),
    settled(today(), {}),
    settled(jsonApi('/api/memorize?scope=due'), []),
  ]);
  const lectureNotes = (lectures?.lectures || []).filter(lecture => lecture.latest).map(lecture => fromLecture({ ...lecture.latest, videoId: lecture.videoId, videoTitle: lecture.videoTitle }));
  return {
    notes: sortNotes([...(library || []).filter(item => item.kind !== 'collection').map(fromLibrary), ...(scripture || []).map(row => fromScripture(row, books)), ...lectureNotes]),
    unavailable: [library ? '' : 'Reading Library', scripture ? '' : 'Scripture notes', lectures ? '' : 'Lecture'].filter(Boolean),
    today: daily, due: Array.isArray(summary) ? summary.slice(0, 20) : [],
  };
}

async function notesHere(url) {
  const source = sourcePageUrl(url), video = youtubeId(source), books = await localBooks();
  if (!source) return { notes: [], video: '' };
  const [library, lecture] = await Promise.all([
    settled(pagedInbox({ kind: 'page', source }, 100), []),
    video ? settled(jsonApi(`/api/lecture-notes?video=${video}`), { notes: [] }) : { notes: [] },
  ]);
  void books;
  return { notes: [...library.map(fromLibrary), ...(lecture.notes || []).map(fromLecture)], video };
}

const post = (path, body, method = 'POST', token = null) => jsonApi(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, false, token);

// Authorization failures do not silently redirect a private note to another home.
async function saveNote(draft) {
  const { feasonAuthToken: token } = await chrome.storage.local.get('feasonAuthToken');
  if (!token) throw Object.assign(new Error(errorMessage(401)), { status: 401 });
  const books = await localBooks();
  const request = notePayload(draft, books);
  if (request.home === 'scripture') {
    try { await post(request.path, request.body, 'POST', token); return { home: 'scripture', reference: draft.context.reference }; }
    catch (error) {
      if (error.status === 403) throw new Error('Scripture notes could not be saved. Your draft is unchanged. Retry, or explicitly choose Reading Library or Journal.');
      throw error;
    }
  }
  if (request.home === 'lecture') {
    const saved = await post(request.path, request.body, 'POST', token);
    // A note that names a verse also sits beside that verse.
    const verse = draft.alsoVerse && parseReference(draft.alsoVerse, books);
    let beside = false;
    if (verse?.verse) beside = await post('/api/scripture/notes/append', { book: verse.book, chapter: verse.chapter, verse: verse.verse, content: request.body.text, label: 'From a talk' }, 'POST', token).then(() => true, () => false);
    return { home: 'lecture', id: saved.notes?.[0]?.id, beside };
  }
  const saved = await post(request.path, request.body, 'POST', token);
  if (draft.memorize && draft.context?.reference) await memorize(draft.context.reference, token).catch(() => {});
  return { home: 'library', id: saved.item?.id };
}

async function memorize(reference, token = null) {
  const data = await passage(reference), books = await localBooks();
  const book = books.find(candidate => candidate.number === data.anchor.book);
  if (!book) throw new Error('Unknown passage.');
  return post('/api/memorize', { ref_book_slug: book.slug, ref_chapter: data.anchor.chapter, ref_verse_start: data.verses[0].verse, ref_verse_end: data.verses.at(-1).verse, text: data.verses.map(v => v.text).join(' ').slice(0, 8000), translation: 'WEB' }, 'POST', token);
}

async function addLine(note, line) {
  const text = line.trim();
  if (!text) throw new Error('Write a line first.');
  if (note.home === 'library' && /^[a-f0-9-]{36}$/i.test(note.sourceId || '')) {
    const { items } = await jsonApi(`/api/reading-inbox?kind=all&id=${note.sourceId}`);
    const item = items?.find(candidate => candidate.id === note.sourceId);
    if (!item) throw new Error('That note is no longer in your library.');
    const stamp = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const saved = await post('/api/reading-inbox', libraryPayload({ ...item, note: `${item.note ? `${item.note}\n\n— ${stamp}\n` : ''}${text}`.slice(0, 12000) }), 'PATCH');
    return { item: saved.item };
  }
  if (note.home === 'scripture' && note.raw) return post('/api/scripture/notes/append', { book: note.raw.book, chapter: note.raw.chapter, verse: note.raw.verse, content: text.slice(0, 8000), label: 'A line added' });
  if (note.home === 'lecture' && /^[a-f0-9-]{36}$/i.test(note.sourceId || '')) return post(`/api/lecture-notes/${note.sourceId}`, { text: `${note.text}\n\n${text}`.slice(0, 5000) }, 'PATCH');
  throw new Error('This note cannot take another line here.');
}

async function seek(query) {
  const books = await localBooks(), found = classifySeek(query, books);
  if (!found.text) return { ...found, notes: [] };
  const q = encodeURIComponent(found.text);
  const [verses, word, library, scripture, lecture] = await Promise.all([
    found.reference ? settled(passage(found.reference), null) : null,
    found.word ? settled(jsonApi(`/api/extension/lexicon?term=${encodeURIComponent(found.word.slice(0, 100))}`), null) : null,
    settled(jsonApi(`/api/reading-inbox?kind=all&q=${q}`), { items: [] }),
    settled(jsonApi(`/api/scripture/notes?q=${q}`), []),
    settled(jsonApi(`/api/lecture-notes?q=${encodeURIComponent(found.text.slice(0, 120))}`), { notes: [] }),
  ]);
  const entry = word?.entry || (word?.matches?.length === 1 ? word.matches[0] : null);
  return {
    ...found, passage: verses, word: entry ? { lemma: entry.lemma, transliteration: entry.transliteration, strongs: entry.strongs, gloss: entry.shortGloss } : null,
    notes: sortNotes([...(library.items || []).filter(item => item.kind !== 'collection').map(fromLibrary), ...(Array.isArray(scripture) ? scripture : []).map(row => fromScripture(row, books)), ...(lecture.notes || []).map(fromLecture)]),
  };
}

async function saveJournal(entry) {
  const fields = ['encrypted_title', 'encrypted_body', 'salt'];
  if (!entry || fields.some(field => typeof entry[field] !== 'string' || !/^[A-Za-z0-9+/=.]+$/.test(entry[field]))) throw new Error('This entry was not sealed. Unlock your journal and try again.');
  const saved = await post('/api/journal', { encrypted_title: entry.encrypted_title, encrypted_body: entry.encrypted_body, iv: '', salt: entry.salt });
  return { id: saved.id };
}

// Inner Mappings live only in feason.com's encrypted browser vault, which the
// extension cannot open. Points wait here, on this device, until they are
// placed by hand on the mapping.
async function currentAccount() {
  const { feasonAuthToken: token } = await chrome.storage.local.get('feasonAuthToken');
  if (!token) throw Object.assign(new Error(errorMessage(401)), { status: 401 });
  return ensureAccount(token);
}
async function mappingQueue(action, draft, id) {
  const owner = await currentAccount(), generation = authGeneration;
  const { feasonMappingQueue: stored } = await chrome.storage.session.get('feasonMappingQueue');
  if (generation !== authGeneration) throw new Error('Account changed.');
  let queue = stored?.owner === owner ? stored.points : [];
  if (action === 'list') return queue;
  const point = action === 'add' ? mappingPoint(draft) : null;
  queue = point ? [...queue, point].slice(-50) : queue.filter(entry => entry.id !== id);
  await chrome.storage.session.set({ feasonMappingQueue: { owner, points: queue } });
  return { point, waiting: queue.length };
}

async function videoState(videoId, action, seconds) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!Number.isInteger(tab?.id) || !videoId || youtubeId(tab.url) !== videoId) throw new Error('Open this talk to return to its moment.');
  const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (id, mode, time) => {
    const url = new URL(location.href);
    const current = url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1];
    if (current !== id) return null;
    const video = document.querySelector('video');
    if (!video || !Number.isFinite(video.currentTime)) return null;
    if (mode === 'seek') {
      if (!Number.isFinite(video.duration) || time > video.duration || time < 0) return null;
      video.currentTime = time;
    } else if (mode === 'pause') video.pause();
    return { seconds: Math.floor(video.currentTime), duration: Number.isFinite(video.duration) ? Math.floor(video.duration) : null };
  }, args: [videoId, action, seconds ?? null] });
  if (!result?.result || !Number.isInteger(result.result.seconds)) throw new Error('The moment is unavailable. Open the talk and try again.');
  return result.result;
}

// Restrict commands to our own composer. No content script or external page
// can ask the worker to sign in, sign out, or publish.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  // The page pen can only hand a selection to Feason's own surface. It cannot
  // read the account, save, sign in, or post.
  if (sender.tab && message?.type === 'feason:pen') {
    const route = penRoute(message, sender.tab);
    if (!route) return false;
    const opening = chrome.sidePanel?.open({ windowId: sender.tab.windowId }).catch(() => openComposer()) || openComposer();
    Promise.all([chrome.storage.session.set({ feasonSelection: route }), opening]).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (![APP_PAGE, PANEL_PAGE, TAB_PAGE].map(page => chrome.runtime.getURL(page)).includes(sender.url)) return false;
  let task;
  if (message?.type === 'feason:status') {
    task = Promise.resolve({ signingIn: Boolean(signingIn), posting: Boolean(posting), chatting: Boolean(chatting) });
  } else if (message?.type === 'feason:ask') {
    chatting ??= askFeasy(message).finally(() => { chatting = undefined; });
    task = chatting;
  } else if (message?.type === 'feason:passage') {
    task = passage(String(message.reference || '').slice(0, 120)).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:word') {
    task = jsonApi(`/api/extension/lexicon?term=${encodeURIComponent(String(message.term || '').slice(0, 100))}`).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:page' && ['scan', 'capture', 'restore', 'clear'].includes(message.action)) {
    task = (message.action === 'clear' ? activePage('clear') : pageCommand(message.action)).then(data => ({ok:true, data}));
  } else if (message?.type === 'feason:inbox-list') {
    const params = new URLSearchParams({ kind: 'all' });
    if (message.cursor) params.set('cursor', String(message.cursor).slice(0, 140));
    if (message.query) params.set('q', String(message.query).slice(0, 200));
    if (message.collection) params.set('collection', String(message.collection).slice(0, 36));
    task = jsonApi(`/api/reading-inbox?${params}`).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:inbox-save') {
    task = jsonApi('/api/reading-inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(libraryPayload(message.item)) }).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:collections') {
    task = collections().then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:inbox-edit') {
    task = jsonApi('/api/reading-inbox', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(libraryPayload(message.item)) }).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:today') {
    task = today().then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:practice-list') {
    task = jsonApi('/api/memorize?scope=due').then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:practice-add') {
    task = jsonApi('/api/memorize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(message.card) }).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:practice-grade' && /^[a-f0-9-]{36}$/i.test(message.id || '')) {
    task = jsonApi(`/api/memorize/${message.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grade: message.grade, publishAchievement: false }) }).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:thread' && /^[a-f0-9-]{36}$/i.test(message.id || '')) {
    task = jsonApi(`/api/razon/threads/${message.id}`).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:downloads') {
    task = offline.list().then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:download') {
    task = offline.save(String(message.reference || '').slice(0, 120), message.audio !== false).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:download-remove') {
    task = offline.remove(message.key).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:inbox-delete') {
    task = jsonApi('/api/reading-inbox', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: message.id }) }).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:notebook') {
    task = notebook().then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:here') {
    task = notesHere(String(message.url || '').slice(0, 2048)).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:context') {
    task = pageContext(message.pen !== false).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:note-save') {
    task = saveNote(message.draft || {}).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:note-line') {
    task = addLine(message.note || {}, String(message.line || '')).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:seek') {
    task = seek(String(message.query || '').slice(0, 200)).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:journal-key') {
    task = jsonApi('/api/journal/key').then(data => ({ ok: true, data: { hasPassphrase: Boolean(data.hasPassphrase), hasPassword: Boolean(data.hasPassword) } }));
  } else if (message?.type === 'feason:journal-verify') {
    task = jsonApi('/api/journal/key', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passphrase: String(message.secret || '') }) }).then(data => ({ ok: true, data: { valid: data.valid === true } }));
  } else if (message?.type === 'feason:journal-save') {
    task = saveJournal(message.entry).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:mapping-queue') {
    task = mappingQueue('add', message.draft || {}).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:mapping-list') {
    task = mappingQueue('list').then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:mapping-remove') {
    task = mappingQueue('remove', null, message.id).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:account') {
    task = currentAccount().then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:offline-passage') {
    task = offline.find(String(message.reference || '').slice(0,120)).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:video-state') {
    task = videoState(message.videoId, 'read').then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:feasy-agree' && typeof message.version === 'string') {
    task = (async () => {
      const owner = await currentAccount();
      const { feasonChatState: chat } = await chrome.storage.session.get('feasonChatState');
      if (!chat?.needsPermission || chat.version !== message.version) throw new Error('Review Feasy’s current permission request first.');
      await chrome.storage.local.set({ feasyPermission: { owner, version: message.version.slice(0, 80) } });
      return { ok: true };
    })();
  } else if (message?.type === 'feason:seek-video' && Number.isInteger(message.seconds)) {
    task = videoState(message.videoId, 'seek', message.seconds).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:journal-list') {
    task = jsonApi('/api/journal').then(data => ({ ok: true, data: (Array.isArray(data) ? data : []).slice(0, 100) }));
  } else if (message?.type === 'feason:video-pause') {
    task = videoState(message.videoId, 'pause').then(data => data.seconds).then(data => ({ ok: true, data }));
  } else if (message?.type === 'feason:open-panel') {
    task = chrome.windows.getCurrent().then(window => chrome.sidePanel.open({ windowId: window.id })).then(() => ({ ok: true }));
  } else if (message?.type === 'feason:sign-in') {
    signingIn ??= signIn().finally(() => { signingIn = undefined; });
    task = signingIn;
  } else if (message?.type === 'feason:post') {
    posting ??= postGleam(message.draft).finally(() => { posting = undefined; });
    task = posting;
  } else if (message?.type === 'feason:sign-out' && !signingIn && !posting) {
    task = (async () => {
      authGeneration++;
      chatController?.abort();
      await chrome.storage.local.remove(['feasonAuthToken', 'feasonDraftOwner']);
      await chrome.storage.session.remove(privateSessionKeys);
      await chrome.storage.local.remove(['feasonMappingQueue', 'feasonPonder', 'feasonRooms', 'feasyPermission']);
      await chrome.storage.local.remove('feasonPlayback');
      return { ok: true };
    })();
  } else {
    return false;
  }
  task.then(sendResponse, (error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Couldn’t complete that action. Reopen Feason and try again.', status: error?.status }));
  return true;
});

// One Feason menu, four items. Nothing is saved, asked, or posted from the
// menu itself: each item opens Feason with the selection ready.
const MENUS = [
  ['feason-note', 'Note this', ['page', 'selection', 'link', 'video']],
  ['feason-ask', 'Ask Feasy about this', ['selection']],
  ['feason-lookup', 'Look up “%s”', ['selection']],
  ['feason-gleam', 'Share as a Gleam…', ['page', 'selection', 'link']],
];
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const [id, title, contexts] of MENUS) chrome.contextMenus.create({ id, title, contexts });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const id = String(info.menuItemId);
  if (!MENUS.some(menu => menu[0] === id)) return;
  // sidePanel.open must run in the context-menu gesture, before an await.
  const opening = chrome.sidePanel?.open({ windowId: tab?.windowId }).catch(() => openComposer()) || openComposer();
  const context = contextSource(info, tab || {});
  const text = String(info.selectionText || '').slice(0, 4000);
  let route;
  if (id === 'feason-gleam') {
    await chrome.storage.session.set({ pendingGleamDraft: draftFromContext(info, tab || {}) });
    route = { view: 'gleam' };
  } else if (id === 'feason-ask') {
    route = { view: 'seek', ask: true, text, url: context.sourceUrl, title: context.sourceTitle };
  } else if (id === 'feason-lookup') {
    route = { view: 'seek', query: text.slice(0, 200) };
  } else {
    route = { view: 'write', quote: text, url: context.sourceUrl, title: context.sourceTitle };
    try {
      const page = await activePage('capture', [], tab);
      if (page.locator?.exact) { route.locator = page.locator; route.quote = page.locator.exact; }
      if (Number.isInteger(page.mediaSeconds)) route.mediaSeconds = page.mediaSeconds;
    } catch { /* The selected text and source link still open as an unsaved note. */ }
  }
  await Promise.all([chrome.storage.session.set({ feasonSelection: { ...route, nonce: Date.now() } }), opening]);
});

chrome.omnibox?.setDefaultSuggestion({ description: 'Seek a verse, a word, or a note you wrote' });
chrome.omnibox?.onInputChanged.addListener(async (text, suggest) => {
  // Local suggestions only. Typing never searches or sends private notes.
  const query = String(text).trim().slice(0, 200), escaped = escapeSuggestion(query);
  if (!query) { suggest([]); return; }
  const found = classifySeek(query, await localBooks().catch(() => []));
  suggest([
    { content: query, description: `Seek <match>${escaped}</match> in your notes` },
    ...(found.reference ? [{ content: found.reference, description: `${escapeSuggestion(found.reference)} <dim>· open the passage</dim>` }] : []),
    ...(found.word ? [{ content: `word ${found.word}`, description: `${escapeSuggestion(found.word)} <dim>· the biblical word</dim>` }] : []),
  ]);
});
chrome.omnibox?.onInputEntered.addListener(async (input, disposition) => {
  try {
    await chrome.storage.session.set({ feasonSelection: { view: 'seek', query: String(input).trim().replace(/^(word|find)\s+/i, '').slice(0, 200), nonce: Date.now() } });
    const url = chrome.runtime.getURL(TAB_PAGE);
    if (disposition === 'currentTab') await chrome.tabs.update({ url });
    else await chrome.tabs.create({ url, active: disposition !== 'newBackgroundTab' });
  } catch { await openComposer(); }
});
chrome.commands?.onCommand.addListener((name, tab) => {
  const view = { 'feason-open-panel': 'page', 'feason-share': 'gleam' }[name];
  if (!view) return;
  const opening = chrome.sidePanel?.open({ windowId: tab?.windowId }).catch(() => openComposer()) || openComposer();
  void Promise.all([opening, chrome.storage.session.set({ feasonSelection: { view, nonce: Date.now() } })]);
});
