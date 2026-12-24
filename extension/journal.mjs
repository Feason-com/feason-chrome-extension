// Seals a journal entry the same way feason.com does, so it opens there like
// any other: PBKDF2-SHA256 (100,000 rounds, a fresh 16-byte salt per save)
// into AES-GCM-256, each field as base64(iv) + '.' + base64(ciphertext).
// The secret is held in memory by the caller and never stored.

function base64(bytes) {
  let binary = '';
  const view = new Uint8Array(bytes);
  for (let index = 0; index < view.length; index += 0x8000) binary += String.fromCharCode(...view.subarray(index, index + 0x8000));
  return btoa(binary);
}
function fromBase64(value) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function deriveKey(secret, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 100_000, salt }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function sealField(key, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return `${base64(iv)}.${base64(cipher)}`;
}

export async function sealEntry(secret, title, body) {
  if (!secret) throw new Error('Unlock your journal first.');
  if (!String(body || '').trim()) throw new Error('Write something before you save.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(secret, salt);
  const heading = String(title || '').trim() || new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  return { encrypted_title: await sealField(key, heading), encrypted_body: await sealField(key, String(body)), iv: '', salt: base64(salt) };
}

export async function openEntry(secret, entry) {
  const key = await deriveKey(secret, fromBase64(entry.salt));
  const open = async field => {
    const [iv, cipher] = String(field).split('.');
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, key, fromBase64(cipher)));
  };
  return { title: await open(entry.encrypted_title), body: await open(entry.encrypted_body) };
}

export function carriedBody(notes) {
  return notes.map(note => `> ${String(note.text).replace(/\n+/g, ' ')}`).join('\n\n') + (notes.length ? '\n\n' : '');
}
