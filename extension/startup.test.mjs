// @vitest-environment jsdom
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';

const digest = token => createHash('sha256').update(token).digest();
const binding = token => ({ owner: token === 'A-token' ? 'account-A' : 'account-B', credential: digest(token).toString('hex') });
const roomA = { id: 'a', name: 'Private A room', terms: ['private'] };

async function startupRace(surface, delayedStage) {
  vi.resetModules();
  document.body.innerHTML = '<main id="app"></main>';
  window.history.replaceState({}, '', surface === 'tab' ? '?surface=tab' : '?surface=popup');
  let token = 'A-token', listener, entered, release, aDigests = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const saves = [];
  const getState = value => ({ ok: true, data: value });
  vi.stubGlobal('crypto',{
    randomUUID,
    subtle: { digest: async (_algorithm, bytes) => {
      const value = new TextDecoder().decode(bytes);
      if (value === 'A-token' && ++aDigests === 2 && delayedStage === 'digest') { entered(); await gate; }
      const output = digest(value);
      return output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength);
    }},
  });
  vi.stubGlobal('chrome',{
    runtime: {
      getURL: asset => 'chrome-extension://synthetic/'+asset,
      sendMessage: async msg => {
        if (msg.type === 'feason:account') return getState(binding(token));
        if (msg.type === 'feason:surface-state') return getState({
          local: { feasonRooms: msg.binding.owner === 'account-A' ? [roomA] : [] },
          session: { feasonChatState: msg.binding.owner === 'account-A' ? { text:'Private A chat' } : null },
        });
        if (msg.type === 'feason:context') {
          if (msg.binding.owner === 'account-A' && delayedStage === 'context') { entered(); await gate; }
          return getState({url: msg.binding.owner === 'account-A' ? 'https://example.com/old-private' : 'https://example.com/b', title: msg.binding.owner==='account-A'?'Private A title':'B title', quote:msg.binding.owner==='account-A'?'Private A quote':'B quote', references: [], themes: []});
        }
        if (msg.type === 'feason:notebook') return getState({ notes:[], due:[], unavailable:[], today:{} });
        if (msg.type === 'feason:local-save') { saves.push(msg); return {ok:true}; }
        return {ok:true};
      },
    },
    storage: { local: { get: async () => ({feasonAuthToken:token}) }, onChanged: { addListener: fn=>{listener=fn;} } },
    tabs: { onActivated:{addListener:()=>{}},onUpdated:{addListener:()=>{}} },
  });
  vi.stubGlobal('fetch', async()=>({json:async()=>[]}));
  await import('./app.mjs');
  await started;
  token='B-token';
  listener({feasonAuthToken:{oldValue:'A-token',newValue:'B-token'}},'local');
  if (surface === 'tab') {
    await vi.waitFor(()=>expect(document.querySelector('nav.tabs')).not.toBeNull());
    const rooms = [...document.querySelectorAll('button')].find(node=>node.textContent==='Rooms');
    rooms.click();
    await vi.waitFor(()=>expect(document.querySelector('[aria-label="Room name"]')).not.toBeNull());
    document.querySelector('[aria-label="Room name"]').value='B only';
    document.querySelector('form.room.new').dispatchEvent(new Event('submit',{cancelable:true}));
    await vi.waitFor(()=>expect(document.body.textContent).toContain('B only'));
  } else {
    await vi.waitFor(()=>expect(document.body.textContent).toContain('B title'));
  }
  release();
  await new Promise(resolve=>setTimeout(resolve,25));
  expect(document.body.textContent).not.toContain('Private A');
  if (surface === 'tab') {
    expect(document.body.textContent).toContain('B only');
    expect(saves).toHaveLength(1);
    expect(saves[0].binding.owner).toBe('account-B');
    expect(saves[0].value.map(room=>room.name)).toEqual(['B only']);
  } else expect(document.body.textContent).toContain('B title');
}
afterEach(()=>{vi.unstubAllGlobals();document.body.innerHTML='';});
it('cannot resurrect account A private startup data after B starts while A credential digest is delayed', async()=>startupRace('tab','digest'));
it('does not paint account A popup context after account B starts during the older context refresh', async()=>startupRace('popup','context'));
