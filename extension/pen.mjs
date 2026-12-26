// The pen on a page: a small pill beside selected text (Note · Ask Feasy ·
// Gleam) and a quiet underline on Bible references with a verse card.
// Chrome serializes this function for chrome.scripting, so it is
// self-contained. It runs only on a page where Feason was chosen, reads only
// the current selection, and can do one thing: hand that selection to Feason.
export function pagePen(references = []) {
  if (window.__feasonPen) { window.__feasonPen.mark(references); return true; }
  const host = document.createElement('feason-pen');
  host.style.cssText = 'all:initial;position:absolute;top:0;left:0;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    .pill, .verse { position:absolute; font:500 13px system-ui, sans-serif; box-sizing:border-box; }
    .pill { display:flex; align-items:center; gap:2px; padding:5px; border-radius:999px; background:#1b1712; box-shadow:0 10px 24px rgba(0,0,0,.25); white-space:nowrap; }
    .pill button { height:34px; padding:0 14px; border:0; border-radius:999px; background:transparent; color:#fbf9f4; font:inherit; cursor:pointer; }
    .pill button:first-child { background:#fbf9f4; color:#1b1712; font-weight:600; }
    .verse { width:320px; padding:16px 18px; border-radius:16px; background:#fbf9f4; border:1px solid #e2dbcc; box-shadow:0 18px 40px rgba(40,30,15,.18); color:#1b1712; display:flex; flex-direction:column; gap:10px; }
    .verse span { font-size:11px; font-weight:600; letter-spacing:2px; color:#7a5c15; text-transform:uppercase; }
    .verse div { display:flex; gap:6px; flex-wrap:wrap; }
    .verse button { height:32px; padding:0 13px; border-radius:999px; border:1px solid #cfc4ae; background:transparent; color:#1b1712; font:500 12px system-ui, sans-serif; cursor:pointer; }
    .verse button:first-child { border:0; background:#1b1712; color:#fbf9f4; font-weight:600; }
    [hidden] { display:none; }`;
  const pill = document.createElement('div'); pill.className = 'pill'; pill.hidden = true;
  const verse = document.createElement('div'); verse.className = 'verse'; verse.hidden = true;
  root.append(style, pill, verse);
  document.documentElement.append(host);

  const normalize = text => String(text || '').replace(/\s+/g, ' ').trim();
  const hand = message => { try { chrome.runtime.sendMessage({ type: 'feason:pen', ...message }); } catch { /* The extension was reloaded. */ } pill.hidden = true; verse.hidden = true; };
  const button = (label, onClick) => { const node = document.createElement('button'); node.type = 'button'; node.textContent = label; node.addEventListener('click', onClick); return node; };
  let current = null;
  pill.append(
    button('Note', () => current && hand({ action: 'note', ...current })),
    button('Ask Feasy', () => current && hand({ action: 'ask', quote: current.quote })),
    button('Gleam', () => current && hand({ action: 'gleam', quote: current.quote })),
  );
  pill.addEventListener('mousedown', event => event.preventDefault());

  function selected() {
    const selection = window.getSelection();
    const exact = selection?.rangeCount ? selection.toString().trim() : '';
    if (!exact || exact.length > 4000) return null;
    const range = selection.getRangeAt(0);
    if (range.commonAncestorContainer.parentElement?.closest('input,textarea,[contenteditable]')) return null;
    const before = range.cloneRange(), after = range.cloneRange();
    before.selectNodeContents(document.body); before.setEnd(range.startContainer, range.startOffset);
    after.selectNodeContents(document.body); after.setStart(range.endContainer, range.endOffset);
    const video = /(^|\.)youtube\.com$/.test(location.hostname) ? document.querySelector('video') : null;
    return { quote: exact, locator: { exact, prefix: normalize(before.toString()).slice(-64), suffix: normalize(after.toString()).slice(0, 64) }, rect: range.getBoundingClientRect(), ...(video && Number.isFinite(video.currentTime) ? { mediaSeconds: Math.floor(video.currentTime) } : {}) };
  }
  function place(node, rect, above) {
    node.hidden = false;
    const top = above ? rect.top + scrollY - node.offsetHeight - 10 : rect.bottom + scrollY + 8;
    node.style.top = `${Math.max(scrollY + 6, top)}px`;
    node.style.left = `${Math.max(6, Math.min(rect.left + scrollX, scrollX + innerWidth - node.offsetWidth - 12))}px`;
  }
  document.addEventListener('mouseup', event => {
    if (event.composedPath().includes(host)) return;
    setTimeout(() => { current = selected(); if (current) place(pill, current.rect, true); else pill.hidden = true; }, 0);
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') { pill.hidden = true; verse.hidden = true; } });
  document.addEventListener('scroll', () => { verse.hidden = true; }, { passive: true });

  // References are underlined with the Highlight API, so the page's own DOM
  // is never rewritten.
  let ranges = [];
  function mark(list) {
    if (!CSS.highlights || typeof Highlight === 'undefined' || !list.length) return;
    ranges = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node, seen = 0;
    while ((node = walker.nextNode()) && seen++ < 8000 && ranges.length < 200) {
      if (node.parentElement?.closest('script,style,textarea,input,[contenteditable]')) continue;
      const text = node.textContent;
      for (const reference of list) {
        const needle = reference.replace('–', '-'), index = text.replace(/[–—]/g, '-').indexOf(needle);
        if (index < 0) continue;
        const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + needle.length);
        ranges.push({ range, reference });
      }
    }
    CSS.highlights.set('feason-reference', new Highlight(...ranges.map(entry => entry.range)));
    if (!document.getElementById('feason-reference-style')) {
      const sheet = document.createElement('style'); sheet.id = 'feason-reference-style';
      sheet.textContent = '::highlight(feason-reference){text-decoration:underline dotted #b08a33;text-decoration-thickness:1.5px;text-underline-offset:3px;}';
      document.head.append(sheet);
    }
  }
  let hover;
  document.addEventListener('mousemove', event => {
    clearTimeout(hover);
    if (event.composedPath().includes(host) || !ranges.length) return;
    hover = setTimeout(() => {
      const hit = ranges.find(entry => [...entry.range.getClientRects()].some(rect => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom));
      if (!hit) return;
      const label = document.createElement('span'); label.textContent = `${hit.reference} · WEB`;
      const actions = document.createElement('div');
      actions.append(
        button('Note on this verse', () => hand({ action: 'verse', reference: hit.reference })),
        button('Read', () => hand({ action: 'lookup', reference: hit.reference })),
        button('Memorize', () => hand({ action: 'memorize', reference: hit.reference })),
      );
      verse.replaceChildren(label, actions);
      place(verse, hit.range.getBoundingClientRect(), false);
    }, 350);
  });
  document.addEventListener('mousedown', event => { if (!event.composedPath().includes(host)) verse.hidden = true; });

  window.__feasonPen = { mark };
  mark(references);
  return true;
}
