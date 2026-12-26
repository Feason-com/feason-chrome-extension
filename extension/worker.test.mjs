import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const id = 'omkblpgeonilpgkdgieiingkigkhhfhn';
const panel = `chrome-extension://${id}/app.html?surface=sidepanel`;
const bind = (token, owner='synthetic-account') => ({ owner, credential: createHash('sha256').update(token).digest('hex') });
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
    if (path === '/api/extension/account') return Response.json({ id: options.headers.Authorization === 'Bearer replacement-token' ? 'different-owner' : 'synthetic-account' });
    const route = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
    const reply = route ? await route[1](options, path) : {};
    return reply instanceof Response ? reply : Response.json(reply);
  }));
  await import('./background.mjs');
  const send = (message, sender = { id, url: panel }) => new Promise((resolve, reject) => { if (!listener({ binding: local.feasonAuthToken ? bind(local.feasonAuthToken, local.feasonAuthToken === 'replacement-token' ? 'different-owner' : 'synthetic-account') : null, ...message }, sender, reply => resolve(reply && reply.ok === true && 'data' in reply ? reply.data : reply))) reject(new Error('No receiver')); });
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
    expect(session.feasonSelection.value).toMatchObject({ view: 'write', quote: 'Hope is a practice.', url: 'https://example.com/essay' });
    expect(session.feasonSelection.value.locator.prefix).toHaveLength(64);
    expect(chrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 7 });
    expect(calls).toEqual([]);
  });

  it('groups four right-click items and opens them without saving, asking or posting', async () => {
    const { installed, chrome, menuClick, session, calls, command } = await harness();
    installed();
    expect(chrome.contextMenus.create.mock.calls.map(call => call[0].title)).toEqual(['Note this', 'Ask Feasy about this', 'Look up “%s”', 'Share as a Gleam…']);
    const tab = { id: 4, windowId: 7, url: 'https://example.com/essay', title: 'Essay' };
    await menuClick({ menuItemId: 'feason-note', selectionText: 'Hope is a practice.', pageUrl: tab.url }, tab);
    expect(session.feasonSelection.value).toMatchObject({ view: 'write', quote: 'Hope is a practice.' });
    await menuClick({ menuItemId: 'feason-gleam', selectionText: 'Hope', pageUrl: `${tab.url}?token=1` }, tab);
    expect(session.pendingGleamDraft.value).toMatchObject({ body: 'Hope', sourceUrl: 'https://example.com/essay' });
    command('feason-share', tab);
    await vi.waitFor(() => expect(session.feasonSelection.value.view).toBe('gleam'));
    expect(calls).toEqual([]);
  });
});

describe('every note finds its home', () => {
  it('reads the page on the device and sends only the note, never the page body', async () => {
    const { send, calls } = await harness({ '/api/reading-inbox': () => ({ item: { id: 'saved' } }) });
    const context = await send({ type: 'feason:context', read: true });
    expect(context).toMatchObject({ url: 'https://example.com/essay', quote: 'Hope is a practice.', references: ['Hebrews 6:19'], themes: ['hope'] });
    expect(calls.every(call => call.path === '/api/extension/account')).toBe(true);
    const saved = await send({ type: 'feason:note-save', draft: { home: 'library', anchor: 'passage', kind: 'question', text: 'What if?', context } });
    expect(saved).toEqual({ home: 'library', id: 'saved' });
    const write = calls.find(call => call.method === 'POST');
    expect(write.body).toMatchObject({ kind: 'page', note: 'What if?', quote: 'Hope is a practice.', tags: ['question', 'ponder'] });
    expect(JSON.stringify(write.body)).not.toContain('See Hebrews');
    expect(write.headers.Authorization).toBe('Bearer synthetic-token');
  });

  it('keeps a rejected Scripture note unsaved until a member explicitly changes its home', async () => {
    const { send, calls } = await harness({
      '/api/scripture/notes/append': () => Response.json({ error: 'Forbidden' }, { status: 403 }),
      '/api/reading-inbox': () => ({ item: { id: 'kept' } }),
    });
    const draft = { home: 'scripture', anchor: 'verse', text: 'Set, not gripped.', context: { url: 'https://example.com/essay', title: 'Essay', reference: 'Hebrews 6:19' } };
    expect(await send({ type: 'feason:note-save', draft })).toMatchObject({ ok: false, error: expect.stringMatching(/draft is unchanged/) });
    expect(calls.some(call => call.path === '/api/reading-inbox')).toBe(false);
    expect(await send({ type: 'feason:note-save', draft: { ...draft, home: 'library', anchor: 'page' } })).toEqual({ home: 'library', id: 'kept' });
    expect(calls.find(call => call.path === '/api/scripture/notes/append').body).toEqual({ book: 58, chapter: 6, verse: 19, content: 'Set, not gripped.', label: 'From Chrome' });
    expect(calls.find(call => call.path === '/api/reading-inbox').body).toMatchObject({ reference: 'Hebrews 6:19', note: 'Set, not gripped.' });
    const nowhere = await send({ type: 'feason:note-save', draft: { ...draft, context: { reference: 'Hebrews 6:19' } } });
    expect(nowhere).toMatchObject({ ok: false, error: expect.stringMatching(/Scripture notes/) });
  });

  it('writes authorized Scripture notes and grades without publishing, and stops denied grades', async () => {
    const card = '11111111-1111-4111-8111-111111111111';
    const { send, calls } = await harness({
      '/api/scripture/notes/append': () => ({ ok: true }),
      [`/api/memorize/${card}`]: options => JSON.parse(options.body).grade === 'good' ? { ok: true } : Response.json({ error: 'Forbidden' }, { status: 403 }),
    });
    expect(await send({ type: 'feason:note-save', draft: { home: 'scripture', text: 'My note', context: { reference: 'John 15:5' } } })).toEqual({ home: 'scripture', reference: 'John 15:5' });
    expect(await send({ type: 'feason:practice-grade', id: card, grade: 'good' })).toEqual({ ok: true });
    expect(await send({ type: 'feason:practice-grade', id: card, grade: 'again' })).toMatchObject({ ok: false, status: 403 });
    for (const call of calls.filter(call => call.method === 'POST')) expect(call.headers.Authorization).toBe('Bearer synthetic-token');
    expect(calls.find(call => call.path === `/api/memorize/${card}`).body).toEqual({ grade: 'good', publishAchievement: false });
  });

  it('isolates temporary mappings and consent across account switches', async () => {
    const { send, local, session } = await harness();
    await send({ type: 'feason:mapping-queue', draft: { text: 'Private previous point' } });
    local.feasonAuthToken = 'replacement-token';
    local.feasonDraftOwner = 'synthetic-account';
    local.feasyPermission = { owner: 'different-owner', version: 'old' };
    local.feasonRooms = [{ name: 'Private previous room' }];
    expect(await send({ type: 'feason:mapping-list' })).toEqual([]);
    expect(session.feasonMappingQueue).toBeUndefined();
    expect(local.feasonRooms).toBeUndefined();
    expect(local.feasyPermission).toBeUndefined();
  });

  it('saves a lecture note at its moment and seeks across every notebook in one answer', async () => {
    const { send, calls } = await harness({
      '/api/lecture-notes': options => options.method === 'POST' ? { notes: [{ id: 'l1' }] } : { notes: [{ id: 'l2', videoId: 'abcdefghijk', t: 1410, text: 'Hope enters within the veil', updatedAt: '2026-12-01' }] },
      '/api/scripture/notes/append': () => ({}),
      '/api/scripture/notes': () => [{ id: 's1', book: 58, chapter: 6, verse: 19, note: 'The anchor of hope', tags: [], updated_at: '2026-12-02' }],
      '/api/reading-inbox': () => ({ items: [{ id: 'p1', kind: 'page', url: 'https://example.com/', note: 'returning is the hope', tags: ['question'], createdAt: '2026-12-03' }, { id: 'c1', kind: 'collection', title: 'Hope' }] }),
      '/api/extension/lexicon': () => ({ entry: { lemma: 'ἐλπίς', transliteration: 'elpis', strongs: 'G1680', shortGloss: 'hope' } }),
    });
    const lecture = await send({ type: 'feason:note-save', draft: { home: 'lecture', text: 'Abraham waited.', alsoVerseOptIn: true, alsoVerse: 'Hebrews 6:15', context: { url: 'https://www.youtube.com/watch?v=abcdefghijk&t=3', title: 'An anchor', mediaSeconds: 761 } } });
    expect(lecture).toEqual({ home: 'lecture', id: 'l1', beside: true });
    expect(calls.find(call => call.path === '/api/lecture-notes').body).toEqual({ videoId: 'abcdefghijk', videoTitle: 'An anchor', t: 761, text: 'Abraham waited.' });
    const found = await send({ type: 'feason:seek', query: 'hope' });
    expect(found.word).toEqual({ lemma: 'ἐλπίς', transliteration: 'elpis', strongs: 'G1680', gloss: 'hope' });
    expect(found.notes.map(note => note.id)).toEqual(['library:p1', 'scripture:s1', 'lecture:l2']);
  });

  it('requires a real moment and refuses to seek in a different active video', async () => {
    const { chrome, send, calls } = await harness();
    const invalid = await send({ type: 'feason:note-save', draft: { home: 'lecture', text: 'A thought', context: { url: 'https://www.youtube.com/watch?v=abcdefghijk' } } });
    expect(invalid).toMatchObject({ ok: false, error: expect.stringMatching(/real moment/) });
    expect(calls.some(c => c.method === 'POST')).toBe(false);
    chrome.tabs.query.mockResolvedValue([{ id: 4, url: 'https://www.youtube.com/watch?v=abcdefghijk' }]);
    const rejected = await send({ type: 'feason:seek-video', videoId: '12345678901', seconds: 42 });
    expect(rejected).toMatchObject({ ok: false });
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    chrome.scripting.executeScript.mockResolvedValue([{ result: { seconds: 42, duration: 120 } }]);
    expect(await send({ type: 'feason:seek-video', videoId: 'abcdefghijk', seconds: 42 })).toEqual({ seconds: 42, duration: 120 });
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ args: ['abcdefghijk', 'seek', 42] }));
  });

  it('accepts only a sealed journal entry and never sees its words', async () => {
    const { send, calls } = await harness({ '/api/journal': () => ({ id: 'j1' }) });
    expect(await send({ type: 'feason:journal-save', entry: { encrypted_title: 'plain words', encrypted_body: 'more', salt: 'x' } })).toMatchObject({ ok: false });
    expect(calls.filter(call => call.method === 'POST')).toEqual([]);
    expect(await send({ type: 'feason:journal-save', entry: { encrypted_title: 'YQ==.Yg==', encrypted_body: 'Yw==.ZA==', salt: 'ZQ==', extra: 'dropped' } })).toEqual({ id: 'j1' });
    expect(calls.at(-1).headers['X-Journal-Owner']).toBe('synthetic-account');
    expect(calls.at(-1).body).toEqual({ encrypted_title: 'YQ==.Yg==', encrypted_body: 'Yw==.ZA==', iv: '', salt: 'ZQ==' });
  });

  it('keeps mapping points on this device and clears them, with every draft, on sign-out', async () => {
    const { send, local, session, calls } = await harness();
    session.gleamDraft = { body: 'x' }; session.noteDraft = { text: 'y' };
    await send({ type: 'feason:mapping-queue', draft: { text: 'What if returning is the hope?' } });
    expect(local.feasonMappingQueue).toBeUndefined();
    expect(session.feasonMappingQueue.value.points).toHaveLength(1);
    expect(await send({ type: 'feason:mapping-list' })).toHaveLength(1);
    expect(calls.every(call => call.path === '/api/extension/account')).toBe(true);
    await send({ type: 'feason:sign-out' });
    expect(local.feasonAuthToken).toBeUndefined();
    expect(local.feasonMappingQueue).toBeUndefined();
    expect(session.gleamDraft).toBeUndefined();
    expect(session.noteDraft).toBeUndefined();
    expect(session.feasonMappingQueue).toBeUndefined();
  });

  it('asks Feasy with the account header, and with the provider permission only after it is agreed', async () => {
    const stream = () => new Response('data: {"type":"text","delta":"Hope rests on promise."}\n\ndata: {"type":"done"}\n\n');
    const { send, calls, session } = await harness({ '/api/razon/chat': stream });
    await send({ type: 'feason:ask', question: 'What is hope?' });
    const first = calls.find(call => call.path === '/api/razon/chat');
    expect(first.headers['X-Feason-Account']).toBe('synthetic-account');
    expect(first.headers['x-feasy-permission']).toBeUndefined();
    expect(session.feasonChatState.value).toMatchObject({ status: 'success', text: 'Hope rests on promise.' });
    expect(await send({ type: 'feason:feasy-agree', version: 'evolved.openai-voyage.1' })).toMatchObject({ ok: false });
    session.feasonChatState = { credential: bind('synthetic-token').credential, value: { needsPermission: true, version: 'evolved.openai-voyage.1' } };
    expect(await send({ type: 'feason:feasy-agree', version: 'evolved.openai-voyage.1' })).toMatchObject({ ok: true });
    await send({ type: 'feason:ask', question: 'What is hope?' });
    expect(calls.filter(call => call.path === '/api/razon/chat').at(-1).headers['x-feasy-permission']).toBe('evolved.openai-voyage.1');
  });
});

describe('initiating surface is bound to the verified account', () => {
  const note = { type:'feason:note-save', draft:{ home:'scripture', text:'previous account private text', context:{reference:'John 15:5'} } };
  const sealed = { type:'feason:journal-save', entry:{encrypted_title:'YQ==.Yg==',encrypted_body:'Yw==.ZA==',salt:'ZQ=='} };
  it('rejects stale note, sealed Journal, AI, consent, draft, sign-out and missing binding before any private request', async () => {
    const { send, local, calls, session } = await harness();
    const a = await send({type:'feason:account'});
    local.feasonAuthToken = 'replacement-token'; // no storage onChanged callback: worst-case stale rendered surface
    const b = await send({type:'feason:account'});
    expect(b.owner).toBe('different-owner');
    for (const message of [note,sealed,{type:'feason:ask',question:'prior private question'},{type:'feason:feasy-agree',version:'v1'},{type:'feason:session-save',key:'gleamDraft',value:{body:'old'}},{type:'feason:sign-out'}]) {
      expect(await send({...message,binding:a})).toMatchObject({ok:false,code:'ACCOUNT_CHANGED'});
    }
    expect(await send({...note,binding:null})).toMatchObject({ok:false,code:'ACCOUNT_CHANGED'});
    expect(calls.filter(c=>c.path!=='/api/extension/account')).toEqual([]);
    expect(session.gleamDraft).toBeUndefined();
    expect(local.feasonAuthToken).toBe('replacement-token');
  });
  it('stops a secondary private write after a credential change during the primary request', async () => {
    let state;
    const {send,local,calls}=await harness({
      '/api/lecture-notes':()=>{state.feasonAuthToken='replacement-token';return {notes:[{id:'saved'}]};},
      '/api/scripture/notes/append':()=>({ok:true}),
    });state=local;
    const binding=await send({type:'feason:account'});
    await send({type:'feason:note-save',binding,draft:{home:'lecture',text:'A thought',alsoVerseOptIn:true,alsoVerse:'Hebrews 6:15',context:{url:'https://youtu.be/abcdefghijk',mediaSeconds:10}}});
    expect(calls.filter(c=>c.method==='POST').map(c=>c.path)).toEqual(['/api/lecture-notes']);
    expect(calls.find(c=>c.method==='POST').headers.Authorization).toBe('Bearer synthetic-token');
  });
  it('returns true lecture details from the index without manufacturing a note', async () => {
    const {send,calls}=await harness({
      '/api/reading-inbox':()=>({items:[]}),
      '/api/scripture/notes':()=>[],
      '/api/lecture-notes':(_options,path)=>path.includes('?video=')?{notes:[{id:'abc',videoId:'abcdefghijk',videoTitle:'Talk',t:72,text:'Real note',updatedAt:'2026-12-24'}]}:{lectures:[{videoId:'abcdefghijk',videoTitle:'Talk',count:1,latest:'Real note',updatedAt:'2026-12-24'}]},
      '/api/memorize':()=>[],
    });
    const book=await send({type:'feason:notebook'});
    expect(book.notes).toHaveLength(1);
    expect(book.notes[0]).toMatchObject({id:'lecture:abc',seconds:72,text:'Real note'});
    expect(calls.find(c=>c.path==='/api/lecture-notes?video=abcdefghijk').headers.Authorization).toBe('Bearer synthetic-token');
  });
  it('does not send page URLs on passive context or failed activeTab capture; explicit lookup strips query', async () => {
    const {send,chrome,calls}=await harness({'/api/reading-inbox':()=>({items:[]})});
    chrome.tabs.query.mockResolvedValue([{id:4,url:'https://example.com/essay?token=private#x'}]);
    const passive=await send({type:'feason:context'});
    expect(passive).toMatchObject({url:'https://example.com/essay',readable:false});
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    chrome.scripting.executeScript.mockRejectedValueOnce(Error('no activeTab'));
    expect(await send({type:'feason:here',url:'https://example.com/essay?token=private'})).toMatchObject({ok:false});
    expect(calls.filter(c=>c.path.startsWith('/api/reading-inbox'))).toEqual([]);
    expect(await send({type:'feason:here',url:'https://example.com/essay?token=private'})).toMatchObject({notes:[]});
    expect(calls.find(c=>c.path.startsWith('/api/reading-inbox')).path).toContain('source=https%3A%2F%2Fexample.com%2Fessay');
    expect(JSON.stringify(calls)).not.toContain('token%3Dprivate');
  });
  it('reports failed optional actions without silently duplicating primary note', async () => {
    const {send,calls}=await harness({
      '/api/lecture-notes':()=>({notes:[{id:'l1'}]}),
      '/api/scripture/notes/append':()=>Response.json({error:'Forbidden'},{status:403}),
      '/api/reading-inbox':()=>({item:{id:'saved'}}),
      '/api/extension/passage':()=>({anchor:{book:43,chapter:15},verses:[{verse:5,text:'WEB sample'}]}),
      '/api/memorize':()=>Response.json({error:'Forbidden'},{status:403}),
    });
    const draft={home:'lecture',text:'Hebrews 6:15',alsoVerse:'Hebrews 6:15',context:{url:'https://youtu.be/abcdefghijk',mediaSeconds:5}};
    expect(await send({type:'feason:note-save',draft})).toEqual({home:'lecture',id:'l1',beside:false});
    expect(calls.some(c=>c.path==='/api/scripture/notes/append')).toBe(false);
    expect(await send({type:'feason:note-save',draft:{...draft,alsoVerseOptIn:true}})).toMatchObject({secondaryFailed:'scripture'});
    expect(await send({type:'feason:note-save',draft:{home:'library',text:'x',memorize:true,context:{url:'https://example.com/',reference:'John 15:5'}}})).toMatchObject({home:'library',id:'saved',secondaryFailed:'memorize'});
    expect(calls.filter(c=>c.method==='POST'&&c.path==='/api/reading-inbox')).toHaveLength(1);
  });
});

describe('critical release lifecycle regressions', () => {
  it('rejects a bad OAuth callback, permits successful retry, and keeps verified same-owner draft', async () => {
    const {send,chrome,local,session}=await harness();
    const first=await send({type:'feason:account'});
    await send({type:'feason:session-save',key:'gleamDraft',value:{clientId:'11111111-1111-4111-8111-111111111111',body:'Same owner draft'}});
    chrome.identity.launchWebAuthFlow.mockResolvedValueOnce('https://evil.example/feason-auth?state=x&token=attacker');
    expect(await send({type:'feason:sign-in'})).toMatchObject({ok:false});
    expect(local.feasonAuthToken).toBe('synthetic-token');
    chrome.identity.launchWebAuthFlow.mockImplementationOnce(async ({url})=>`https://${id}.chromiumapp.org/feason-auth?state=${new URL(url).searchParams.get('state')}&token=refreshed-token`);
    expect(await send({type:'feason:sign-in'})).toMatchObject({ok:true});
    const second=await send({type:'feason:account'});
    expect(second.owner).toBe(first.owner);
    expect(second.credential).not.toBe(first.credential);
    expect((await send({type:'feason:surface-state',binding:second})).session.gleamDraft.body).toBe('Same owner draft');
    expect(session.gleamDraft.owner).toBe('synthetic-account');
  });
  it('discards a delayed private response after the token changed before notification', async()=>{
    let finish, entered; const gate=new Promise(resolve=>{finish=resolve;}); const started=new Promise(resolve=>{entered=resolve;});
    const {send,local,calls}=await harness({'/api/memorize':async()=>{entered();await gate;return [{secret:'prior account'}];}});
    const binding=await send({type:'feason:account'});const pending=send({type:'feason:practice-list',binding});
    await started;local.feasonAuthToken='replacement-token';finish();
    expect(await pending).toMatchObject({ok:false});
    expect(calls.find(c=>c.path==='/api/memorize?scope=due').headers.Authorization).toBe('Bearer synthetic-token');
  });
  it('deduplicates concurrent Gleam requests and preserves the accepted draft receipt across surfaces', async()=>{
    let finish, entered; const gate=new Promise(resolve=>{finish=resolve;}); const started=new Promise(resolve=>{entered=resolve;});
    const {send,calls}=await harness({'/api/gleams':async()=>{entered();await gate;return {id:'posted-once'};}});
    const draft={clientId:'11111111-1111-4111-8111-111111111111',category:'reflection',body:'A synthetic reflection'};
    const binding=await send({type:'feason:account'});
    const one=send({type:'feason:post',draft,binding});await started;
    const two=send({type:'feason:post',draft,binding},{id,url:`chrome-extension://${id}/app.html`});
    finish();expect(await one).toMatchObject({ok:true});expect(await two).toMatchObject({ok:true});
    expect(await send({type:'feason:post',draft,binding})).toMatchObject({ok:true});
    expect(calls.filter(c=>c.path==='/api/gleams')).toHaveLength(1);
    const snapshot=await send({type:'feason:surface-state',binding});
    expect(snapshot.session.feasonPostState).toMatchObject({status:'success',id:'posted-once'});
    expect(snapshot.session.gleamDraft).toBeNull();
  });
  it('rejects stale cross-surface edits and expired account verification without releasing drafts', async()=>{
    const {send,local,calls}=await harness();
    const old=await send({type:'feason:account'});
    local.feasonAuthToken='replacement-token';const next=await send({type:'feason:account'});
    expect(await send({type:'feason:session-save',key:'gleamDraft',value:{body:'new draft'},binding:next})).toMatchObject({ok:true});
    expect(await send({type:'feason:session-save',key:'gleamDraft',value:{body:'old draft'},binding:old},{id,url:`chrome-extension://${id}/app.html`})).toMatchObject({ok:false,code:'ACCOUNT_CHANGED'});
    expect((await send({type:'feason:surface-state',binding:next})).session.gleamDraft.body).toBe('new draft');
    expect(calls.every(c=>c.path==='/api/extension/account')).toBe(true);
  });
});
