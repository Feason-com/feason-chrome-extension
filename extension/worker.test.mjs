import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const id = 'omkblpgeonilpgkdgieiingkigkhhfhn';
const panel = `chrome-extension://${id}/app.html?surface=sidepanel`;
const booksJson = readFileSync(new URL('./books.json', import.meta.url), 'utf8');

async function harness(routes = {}) {
  vi.resetModules();
  const local = { feasonAuthToken: 'synthetic-token' }, session = {};
  const area = data => ({
    get: vi.fn(async keys => Object.fromEntries([keys].flat().map(key => [key, data[key]]))),
    set: vi.fn(async values => { Object.assign(data, values); }),
    remove: vi.fn(async keys => { for (const key of [keys].flat()) delete data[key]; }),
  });
  let listener, menuClick, command, installed;
  const chrome = {
    runtime: { id, getURL: path => `chrome-extension://${id}/${path}`, onMessage: { addListener: fn => { listener = fn; } }, onInstalled: { addListener: fn => { installed = fn; } } },
    storage: { local: area(local), session: area(session), onChanged: { addListener: vi.fn() } },
    tabs: { query: vi.fn(async () => [{ id: 4, windowId: 7, title: 'The quiet work of hope', url: 'https://example.com/essay#x' }]), create: vi.fn(), update: vi.fn() },
    scripting: { executeScript: vi.fn(async () => [{ result: { url: 'https://example.com/essay', title: 'The quiet work of hope', text: 'See Hebrews 6:19 on hope.', locator: { exact: 'Hope is a practice.', prefix: '', suffix: '' }, mediaSeconds: null } }]) },
    omnibox: { setDefaultSuggestion: vi.fn(), onInputChanged: { addListener: vi.fn() }, onInputEntered: { addListener: vi.fn() } },
    commands: { onCommand: { addListener: fn => { command = fn; } } },
    action: { openPopup: vi.fn(async () => {}) }, windows: { create: vi.fn(), getCurrent: vi.fn(async () => ({ id: 7 })) },
    sidePanel: { open: vi.fn(async () => {}) }, identity: { getRedirectURL: () => `https://${id}.chromiumapp.org/feason-auth`, launchWebAuthFlow: vi.fn() },
    contextMenus: { removeAll: vi.fn(done => done()), create: vi.fn(), onClicked: { addListener: fn => { menuClick = fn; } } },
  };
  const calls = [];
  vi.stubGlobal('chrome', chrome);
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('books.json')) return new Response(booksJson);
    const path = target.replace('https://www.feason.com', '');
    calls.push({ path, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : undefined, headers: options.headers || {} });
    if (path === '/api/extension/account') return Response.json({ id: 'synthetic-account' });
    const route = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
    const reply = route ? route[1](options) : {};
    return reply instanceof Response ? reply : Response.json(reply);
  }));
  await import('./background.mjs');
  const send = (message, sender = { id, url: panel }) => new Promise((resolve, reject) => { if (!listener(message, sender, reply => resolve(reply && reply.ok === true && 'data' in reply ? reply.data : reply))) reject(new Error('No receiver')); });
  return { chrome, local, session, send, calls, menuClick: (...args) => menuClick(...args), command: (...args) => command(...args), installed: () => installed() };
}

beforeEach(() => { vi.useRealTimers(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('who may ask the worker', () => {
  it('serves only Feason’s own surfaces and lets the page pen hand over a bounded selection, nothing else', async () => {
    const { send, session, chrome, calls } = await harness();
    await expect(send({ type: 'feason:notebook' }, { id, url: `chrome-extension://${id}/other.html` })).rejects.toThrow();
    await expect(send({ type: 'feason:notebook' }, { id: 'someone-else', url: panel })).rejects.toThrow();
    const tab = { id: 4, windowId: 7, url: 'https://example.com/essay?x=1#frag', title: 'Essay' };
    await expect(send({ type: 'feason:note-save', draft: {} }, { id, tab, url: tab.url })).rejects.toThrow();
    await expect(send({ type: 'feason:pen', action: 'post' }, { id, tab, url: tab.url })).rejects.toThrow();
    await send({ type: 'feason:pen', action: 'note', quote: 'Hope is a practice.', locator: { exact: 'Hope is a practice.', prefix: 'x'.repeat(200), suffix: '' } }, { id, tab, url: tab.url });
    expect(session.feasonSelection).toMatchObject({ view: 'write', quote: 'Hope is a practice.', url: 'https://example.com/essay?x=1' });
    expect(session.feasonSelection.locator.prefix).toHaveLength(64);
    expect(chrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 7 });
    expect(calls).toEqual([]);
  });

  it('groups four right-click items and opens them without saving, asking or posting', async () => {
    const { installed, chrome, menuClick, session, calls, command } = await harness();
    installed();
    expect(chrome.contextMenus.create.mock.calls.map(call => call[0].title)).toEqual(['Note this', 'Ask Feasy about this', 'Look up “%s”', 'Share as a Gleam…']);
    const tab = { id: 4, windowId: 7, url: 'https://example.com/essay', title: 'Essay' };
    await menuClick({ menuItemId: 'feason-note', selectionText: 'Hope is a practice.', pageUrl: tab.url }, tab);
    expect(session.feasonSelection).toMatchObject({ view: 'write', quote: 'Hope is a practice.' });
    await menuClick({ menuItemId: 'feason-gleam', selectionText: 'Hope', pageUrl: `${tab.url}?token=1` }, tab);
    expect(session.pendingGleamDraft).toMatchObject({ body: 'Hope', sourceUrl: 'https://example.com/essay' });
    command('feason-share', tab);
    await vi.waitFor(() => expect(session.feasonSelection.view).toBe('gleam'));
    expect(calls).toEqual([]);
  });
});

describe('every note finds its home', () => {
  it('reads the page on the device and sends only the note, never the page body', async () => {
    const { send, calls } = await harness({ '/api/reading-inbox': () => ({ item: { id: 'saved' } }) });
    const context = await send({ type: 'feason:context' });
    expect(context).toMatchObject({ url: 'https://example.com/essay', quote: 'Hope is a practice.', references: ['Hebrews 6:19'], themes: ['hope'] });
    expect(calls).toEqual([]);
    const saved = await send({ type: 'feason:note-save', draft: { home: 'library', anchor: 'passage', kind: 'question', text: 'What if?', context } });
    expect(saved).toEqual({ home: 'library', id: 'saved' });
    const write = calls.find(call => call.method === 'POST');
    expect(write.body).toMatchObject({ kind: 'page', note: 'What if?', quote: 'Hope is a practice.', tags: ['question', 'ponder'] });
    expect(JSON.stringify(write.body)).not.toContain('See Hebrews');
    expect(write.headers.Authorization).toBe('Bearer synthetic-token');
  });

  it('keeps a Scripture note in the Reading Library, and says so, when Feason refuses the extension', async () => {
    const { send, calls } = await harness({
      '/api/scripture/notes/append': () => Response.json({ error: 'Forbidden' }, { status: 403 }),
      '/api/reading-inbox': () => ({ item: { id: 'kept' } }),
    });
    const draft = { home: 'scripture', anchor: 'verse', text: 'Set, not gripped.', context: { url: 'https://example.com/essay', title: 'Essay', reference: 'Hebrews 6:19' } };
    expect(await send({ type: 'feason:note-save', draft })).toEqual({ home: 'library', id: 'kept', fallbackFrom: 'scripture' });
    expect(calls.find(call => call.path === '/api/scripture/notes/append').body).toEqual({ book: 58, chapter: 6, verse: 19, content: 'Set, not gripped.', label: 'From Chrome' });
    expect(calls.find(call => call.path === '/api/reading-inbox').body).toMatchObject({ reference: 'Hebrews 6:19', note: 'Set, not gripped.' });
    const nowhere = await send({ type: 'feason:note-save', draft: { ...draft, context: { reference: 'Hebrews 6:19' } } });
    expect(nowhere).toMatchObject({ ok: false, error: expect.stringMatching(/Scripture notes/) });
  });

  it('saves a lecture note at its moment and seeks across every notebook in one answer', async () => {
    const { send, calls } = await harness({
      '/api/lecture-notes': options => options.method === 'POST' ? { notes: [{ id: 'l1' }] } : { notes: [{ id: 'l2', videoId: 'abcdefghijk', t: 1410, text: 'Hope enters within the veil', updatedAt: '2026-12-01' }] },
      '/api/scripture/notes/append': () => ({}),
      '/api/scripture/notes': () => [{ id: 's1', book: 58, chapter: 6, verse: 19, note: 'The anchor of hope', tags: [], updated_at: '2026-12-02' }],
      '/api/reading-inbox': () => ({ items: [{ id: 'p1', kind: 'page', url: 'https://example.com/', note: 'returning is the hope', tags: ['question'], createdAt: '2026-12-03' }, { id: 'c1', kind: 'collection', title: 'Hope' }] }),
      '/api/extension/lexicon': () => ({ entry: { lemma: 'ἐλπίς', transliteration: 'elpis', strongs: 'G1680', shortGloss: 'hope' } }),
    });
    const lecture = await send({ type: 'feason:note-save', draft: { home: 'lecture', text: 'Abraham waited.', alsoVerse: 'Hebrews 6:15', context: { url: 'https://www.youtube.com/watch?v=abcdefghijk&t=3', title: 'An anchor', mediaSeconds: 761 } } });
    expect(lecture).toEqual({ home: 'lecture', id: 'l1', beside: true });
    expect(calls.find(call => call.path === '/api/lecture-notes').body).toEqual({ videoId: 'abcdefghijk', videoTitle: 'An anchor', t: 761, text: 'Abraham waited.' });
    const found = await send({ type: 'feason:seek', query: 'hope' });
    expect(found.word).toEqual({ lemma: 'ἐλπίς', transliteration: 'elpis', strongs: 'G1680', gloss: 'hope' });
    expect(found.notes.map(note => note.id)).toEqual(['library:p1', 'scripture:s1', 'lecture:l2']);
  });

  it('accepts only a sealed journal entry and never sees its words', async () => {
    const { send, calls } = await harness({ '/api/journal': () => ({ id: 'j1' }) });
    expect(await send({ type: 'feason:journal-save', entry: { encrypted_title: 'plain words', encrypted_body: 'more', salt: 'x' } })).toMatchObject({ ok: false });
    expect(calls.filter(call => call.method === 'POST')).toEqual([]);
    expect(await send({ type: 'feason:journal-save', entry: { encrypted_title: 'YQ==.Yg==', encrypted_body: 'Yw==.ZA==', salt: 'ZQ==', extra: 'dropped' } })).toEqual({ id: 'j1' });
    expect(calls.at(-1).body).toEqual({ encrypted_title: 'YQ==.Yg==', encrypted_body: 'Yw==.ZA==', iv: '', salt: 'ZQ==' });
  });

  it('keeps mapping points on this device and clears them, with every draft, on sign-out', async () => {
    const { send, local, session, calls } = await harness();
    session.gleamDraft = { body: 'x' }; session.noteDraft = { text: 'y' };
    await send({ type: 'feason:mapping-queue', draft: { text: 'What if returning is the hope?' } });
    expect(local.feasonMappingQueue).toHaveLength(1);
    expect(calls).toEqual([]);
    await send({ type: 'feason:sign-out' });
    expect(local.feasonAuthToken).toBeUndefined();
    expect(local.feasonMappingQueue).toBeUndefined();
    expect(session.gleamDraft).toBeUndefined();
    expect(session.noteDraft).toBeUndefined();
  });

  it('asks Feasy with the account header, and with the provider permission only after it is agreed', async () => {
    const stream = () => new Response('data: {"type":"text","delta":"Hope rests on promise."}\n\ndata: {"type":"done"}\n\n');
    const { send, calls, session } = await harness({ '/api/razon/chat': stream });
    await send({ type: 'feason:ask', question: 'What is hope?' });
    const first = calls.find(call => call.path === '/api/razon/chat');
    expect(first.headers['X-Feason-Account']).toBe('synthetic-account');
    expect(first.headers['x-feasy-permission']).toBeUndefined();
    expect(session.feasonChatState).toMatchObject({ status: 'success', text: 'Hope rests on promise.' });
    await send({ type: 'feason:feasy-agree', version: 'evolved.openai-voyage.1' });
    await send({ type: 'feason:ask', question: 'What is hope?' });
    expect(calls.filter(call => call.path === '/api/razon/chat').at(-1).headers['x-feasy-permission']).toBe('evolved.openai-voyage.1');
  });
});
