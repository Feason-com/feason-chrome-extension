// Small DOM helpers shared by every Feason surface. Text from pages, the
// account, or Feasy is always set as text, never parsed as HTML.

const SVG_NS = 'http://www.w3.org/2000/svg';

export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const node = document.createElement(name || 'div');
  if (classes.length) node.className = classes.join(' ');
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = `${node.className} ${value}`.trim();
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      // A detached old-account control must not invoke a new account's binding.
      const initiatingBinding = accountBinding;
      node.addEventListener(key.slice(2), event => {
        if (initiatingBinding === accountBinding) value.call(node, event);
      });
    }
    else if (key in node && !['list', 'form', 'type'].includes(key)) node[key] = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function replace(node, ...children) {
  node.replaceChildren();
  append(node, children);
  return node;
}

// Icons are drawn from fixed path data in this file only.
const ICONS = {
  pen: { d: ['M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z', 'M14.5 6.5l3 3'] },
  seek: { d: ['m20 20-4.6-4.6'], circle: [10.5, 10.5, 6.5] },
  lock: { d: ['M8 11V8a4 4 0 0 1 8 0v3'], rect: [5, 11, 14, 10, 2] },
  vault: { d: ['M3 9h18'], rect: [3, 5, 18, 14, 2] },
  book: { d: ['M5 4.5h9a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z', 'M5 17a3 3 0 0 1 3-3h9'] },
  cycle: { d: ['M4 11a8 8 0 0 1 14-4.3L20 9M20 4v5h-5M20 13a8 8 0 0 1-14 4.3L4 15M4 20v-5h5'] },
  close: { d: ['M6 6l12 12M18 6 6 18'] },
  link: { d: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'] },
  settings: { d: ['M4 7h10M18 7h2M4 17h4M12 17h8'], circles: [[16, 7, 2], [10, 17, 2]] },
  anchor: { d: ['M12 7v13M5 13a7 7 0 0 0 14 0M8 10h8'], circle: [12, 5, 2] },
  flame: { d: ['M12 2.8c2.4 2.8 3.6 4.8 3.6 6.7a3.6 3.6 0 0 1-7.2 0c0-1.9 1.2-3.9 3.6-6.7z', 'M9 21h6M12 13.2V21'] },
  star: { fill: 'M12 2 14 10 22 12 14 14 12 22 10 14 2 12 10 10Z' },
};

export function icon(name, size = 16, strokeWidth = 1.7) {
  const spec = ICONS[name];
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  const add = (tagName, attributes) => {
    const element = document.createElementNS(SVG_NS, tagName);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    svg.append(element);
  };
  if (spec.fill) { add('path', { d: spec.fill, fill: 'currentColor' }); return svg; }
  svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', strokeWidth); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  for (const d of spec.d || []) add('path', { d });
  if (spec.rect) add('rect', { x: spec.rect[0], y: spec.rect[1], width: spec.rect[2], height: spec.rect[3], rx: spec.rect[4] });
  for (const [cx, cy, r] of [...(spec.circle ? [spec.circle] : []), ...(spec.circles || [])]) add('circle', { cx, cy, r });
  return svg;
}

// The surface owns only its verified account binding, never a replacement
// credential fetched on behalf of a stale UI. The worker independently validates it.
let accountBinding = null;
export function setAccountBinding(binding) { accountBinding = binding; }
export function getAccountBinding() { return accountBinding; }
export async function send(type, payload = {}, binding = accountBinding) {
  const result = await chrome.runtime.sendMessage({ type, ...payload, binding });
  if (!result || result.ok === false) {
    throw Object.assign(new Error(result?.error || 'Couldn’t complete that. Try again.'), { status: result?.status, code: result?.code });
  }
  return 'data' in result ? result.data : result;
}

// Wraps the occurrences of a query in <mark>, building nodes rather than HTML.
export function marked(text, query) {
  const value = String(text || ''), needle = String(query || '').trim();
  if (!needle) return [value];
  const parts = [], lower = value.toLowerCase(), find = needle.toLowerCase();
  let index = 0, hit;
  while ((hit = lower.indexOf(find, index)) >= 0 && parts.length < 40) {
    if (hit > index) parts.push(value.slice(index, hit));
    parts.push(h('mark', { text: value.slice(hit, hit + needle.length) }));
    index = hit + needle.length;
  }
  parts.push(value.slice(index));
  return parts;
}

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function clockTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function relativeDay(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(date.getFullYear(), date.getMonth(), date.getDate())) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return date.toLocaleDateString([], { weekday: 'long' });
  if (date.getFullYear() === now.getFullYear()) return `in ${date.toLocaleDateString([], { month: 'long' })}`;
  return date.toLocaleDateString([], { month: 'long', year: 'numeric' });
}
