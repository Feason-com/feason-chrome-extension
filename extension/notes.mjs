// The notebook's rules, kept free of Chrome and DOM so they can be tested.
// The extension keeps no library of its own: every note is written into a
// notebook Feason already has, chosen by what the note is written on.
import { findPageReferences, sourcePageUrl, videoTimestamp } from './library.mjs';
import { safeWebUrl } from './shared.mjs';

export const KINDS = ['reflection', 'question', 'action'];
export const KIND_LABELS = { reflection: 'Reflection', question: 'Question', action: 'Action' };

// Three honest marks for where a note lives.
export const HOMES = {
  scripture: { label: 'Scripture notes', mark: 'account' },
  lecture: { label: 'Lecture', mark: 'account' },
  library: { label: 'Reading Library', mark: 'account' },
  journal: { label: 'Journal', mark: 'sealed' },
  mapping: { label: 'Inner Mappings', mark: 'browser' },
};
export const MARK_LABELS = { account: 'ACCOUNT', sealed: 'SEALED', browser: 'THIS BROWSER' };

const THEMES = ['hope', 'prayer', 'faith', 'love', 'grace', 'mercy', 'joy', 'peace', 'suffering', 'wisdom', 'forgiveness', 'repentance', 'covenant', 'kingdom', 'holiness', 'worship', 'patience', 'humility', 'justice', 'rest', 'abide', 'anchor', 'promise', 'trust', 'fear', 'gratitude'];
const ACTION_START = /^(bring|write|call|pray for|read|ask|send|share|start|try|remember to|memorize|invite|visit|give|thank|forgive|tell|email|text)\b/i;

export function suggestKind(text) {
  const value = String(text || '').trim();
  if (/\?\s*$/.test(value)) return 'question';
  if (ACTION_START.test(value)) return 'action';
  return 'reflection';
}

export function kindFromTags(tags) {
  return (Array.isArray(tags) ? tags : []).map(tag => String(tag).toLowerCase()).find(tag => KINDS.includes(tag)) || '';
}

export function youtubeId(value) {
  const match = /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})$/.exec(sourcePageUrl(value));
  return match ? match[1] : '';
}

// Found on the device: references the reader catalog knows, and plain themes.
export function noticed(text, books) {
  const value = String(text || '').slice(0, 100_000);
  const lower = value.toLowerCase();
  return {
    references: findPageReferences(value, books).slice(0, 6).map(found => found.reference),
    themes: THEMES.filter(theme => new RegExp(`\\b${theme}\\b`).test(lower)).slice(0, 4),
  };
}

export function parseReference(reference, books) {
  const match = /^(.+?)\s+(\d{1,3})(?::(\d{1,3})(?:[-–—](\d{1,3}))?)?$/.exec(String(reference || '').trim());
  const book = match && books.find(candidate => candidate.name.toLowerCase() === match[1].toLowerCase());
  if (!book) return null;
  return { book: book.number, slug: book.slug, name: book.name, chapter: Number(match[2]), verse: match[3] ? Number(match[3]) : null, verseEnd: match[4] ? Number(match[4]) : null };
}

export function referenceLabel(row, books) {
  const book = books.find(candidate => candidate.number === row.book);
  return `${book?.name || `Book ${row.book}`} ${row.chapter}${row.verse ? `:${row.verse}` : ''}${row.verse_end ? `–${row.verse_end}` : ''}`;
}

// What a note can be written on, from what the page gave us.
export function anchorChoices(context = {}) {
  const choices = [];
  if (context.reference) choices.push({ type: 'verse', label: 'The verse', reference: context.reference });
  if (Number.isInteger(context.mediaSeconds) && youtubeId(context.url)) choices.push({ type: 'moment', label: `This moment · ${videoTimestamp(context.mediaSeconds)}` });
  if (context.quote) choices.push({ type: 'passage', label: 'The passage' });
  if (safeWebUrl(context.url)) choices.push({ type: 'page', label: 'The page' });
  choices.push({ type: 'none', label: 'Nothing' });
  return choices;
}

export function defaultAnchor(context = {}) {
  const types = anchorChoices(context).map(choice => choice.type);
  if (context.prefer && types.includes(context.prefer)) return context.prefer;
  return ['moment', 'passage', 'verse', 'page', 'none'].find(type => types.includes(type));
}

export function homesFor(anchorType, context = {}, books = []) {
  const verse = parseReference(context.reference, books);
  const homes = [];
  if (anchorType === 'verse' && verse?.verse) homes.push('scripture');
  if (anchorType === 'moment') homes.push('lecture');
  if (['passage', 'page', 'moment'].includes(anchorType) || (anchorType === 'verse' && safeWebUrl(context.url))) homes.push('library');
  homes.push('journal', 'mapping');
  return [...new Set(homes)];
}

export function homeReason(anchorType) {
  return { verse: 'because this note is written on a verse', moment: 'because this note is written on a talk', passage: 'because this note is written on a passage', page: 'because this note is written on a page', none: 'because this note stands on its own' }[anchorType];
}

// The request the worker sends for a note. Journal and mapping notes never
// reach this function: they are sealed or stay in this browser.
export function notePayload(draft, books) {
  const text = String(draft.text || '').trim();
  const kind = KINDS.includes(draft.kind) ? draft.kind : '';
  const context = draft.context || {};
  if (draft.home === 'scripture') {
    const verse = parseReference(context.reference, books);
    if (!verse?.verse) throw new Error('Choose a single verse for a Scripture note.');
    if (!text) throw new Error('Write a note for this verse first.');
    return { home: 'scripture', path: '/api/scripture/notes/append', body: { book: verse.book, chapter: verse.chapter, verse: verse.verse, content: text.slice(0, 8000), label: 'From Chrome' } };
  }
  if (draft.home === 'lecture') {
    const videoId = youtubeId(context.url);
    if (!videoId) throw new Error('Lecture notes need a YouTube talk.');
    if (!Number.isFinite(context.mediaSeconds) || context.mediaSeconds < 0 || context.mediaSeconds > 86400) throw new Error('Capture a real moment in the talk before saving.');
    if (!text) throw new Error('Write what is worth keeping from this moment.');
    return { home: 'lecture', path: '/api/lecture-notes', body: { videoId, videoTitle: String(context.title || '').slice(0, 300), t: Math.max(0, Math.floor(context.mediaSeconds || 0)), text: text.slice(0, 5000) } };
  }
  if (draft.home === 'library') {
    const url = sourcePageUrl(context.url);
    if (!url) throw new Error('Open a public page to keep it in your Reading Library.');
    const usesPassage = draft.anchor === 'passage' && context.quote;
    const tags = [kind, draft.ponder === false ? '' : 'ponder'].filter(Boolean);
    return {
      home: 'library', path: '/api/reading-inbox',
      body: {
        kind: 'page', url, title: String(context.title || '').slice(0, 200), note: text.slice(0, 12000), tags,
        ...(usesPassage ? { quote: String(context.quote).slice(0, 4000) } : {}),
        ...(usesPassage && context.locator?.exact === context.quote ? { locator: context.locator } : {}),
        ...(context.reference ? { reference: String(context.reference).slice(0, 120) } : {}),
        ...(draft.anchor === 'moment' && Number.isInteger(context.mediaSeconds) && youtubeId(url) ? { mediaSeconds: context.mediaSeconds } : {}),
      },
    };
  }
  throw new Error('Choose where this note lives.');
}

// One card shape for every notebook Feason keeps.
export function fromLibrary(item) {
  const seconds = Number.isInteger(item.mediaSeconds) ? item.mediaSeconds : null;
  return {
    id: `library:${item.id}`, home: 'library', sourceId: item.id, revision: item.revision, raw: item,
    shape: item.kind === 'workspace' ? 'study' : seconds != null ? 'moment' : item.quote ? 'passage' : 'page',
    text: item.note || '', kind: kindFromTags(item.tags), quote: item.quote || '', reference: item.reference || '',
    url: item.url || '', title: item.title || '', seconds, tags: item.tags || [], at: item.createdAt, updatedAt: item.updatedAt,
  };
}
export function fromScripture(row, books) {
  return {
    id: `scripture:${row.id}`, home: 'scripture', sourceId: row.id, shape: 'verse', raw: row,
    text: row.note || '', kind: kindFromTags(row.tags), quote: '', reference: referenceLabel(row, books),
    url: '', title: '', seconds: null, tags: row.tags || [], at: row.created_at, updatedAt: row.updated_at,
  };
}
export function fromLecture(note) {
  return {
    id: `lecture:${note.id}`, home: 'lecture', sourceId: note.id, shape: 'moment', raw: note,
    text: note.text || '', kind: suggestKind(note.text) === 'question' ? 'question' : '', quote: '', reference: '',
    url: `https://www.youtube.com/watch?v=${note.videoId}`, title: note.videoTitle || 'A talk', seconds: note.t, tags: [], at: note.updatedAt, updatedAt: note.updatedAt,
  };
}

export function cardLabel(note) {
  if (note.shape === 'verse') return `Scripture note · ${note.reference}`;
  if (note.shape === 'moment') return note.home === 'lecture' ? 'Lecture note' : 'On a talk';
  if (note.shape === 'study') return 'Study';
  if (!note.text) return 'Kept without a note';
  return note.shape === 'passage' ? 'On a passage' : 'On a page';
}

export const FILTERS = [
  ['all', 'All notes', () => true],
  ['scripture', 'On Scripture', note => note.shape === 'verse' || Boolean(note.reference)],
  ['talks', 'On talks', note => note.shape === 'moment'],
  ['pages', 'On pages', note => note.shape === 'page' || note.shape === 'passage'],
  ['questions', 'Questions', note => note.kind === 'question'],
  ['actions', 'Actions', note => note.kind === 'action'],
  ['kept', 'Kept without a note', note => !note.text && note.home === 'library' && note.shape !== 'study'],
];

export function sortNotes(notes) {
  return [...notes].sort((a, b) => String(b.updatedAt || b.at || '').localeCompare(String(a.updatedAt || a.at || '')));
}

export function matchesTerms(note, terms) {
  const haystack = [note.text, note.quote, note.reference, note.title, ...(note.tags || [])].join(' ').toLowerCase();
  return terms.some(term => term && haystack.includes(String(term).toLowerCase()));
}

// One bar: a passage, a word, what you wrote, or a question for Feasy.
export function classifySeek(input, books) {
  const query = String(input || '').trim().slice(0, 200);
  if (!query) return { query, text: '', reference: '', word: '', question: '' };
  const asked = query.startsWith('?') || /\?$/.test(query);
  const text = query.replace(/^\?\s*/, '');
  const reference = asked ? '' : findPageReferences(text, books)[0]?.reference || '';
  const single = !reference && !asked && /^[\p{L}\p{M}\d'’-]{2,40}$/u.test(text);
  return { query, text, reference, word: single ? text : '', question: asked ? text.slice(0, 350) : '' };
}

// Ponder: your own words back, three a day. Due verses first, then one older
// note, then a page kept without a word.
export function ponderQueue({ due = [], notes = [], dismissed = [], today = new Date(), limit = 3 }) {
  const queue = due.slice(0, 2).map(card => ({ type: 'recall', id: `recall:${card.id}`, card }));
  const day = Math.floor(today.getTime() / 86_400_000);
  const open = notes.filter(note => !dismissed.includes(note.id) && note.shape !== 'study');
  const old = open.filter(note => note.text && today - new Date(note.at) > 14 * 86_400_000 && (note.home !== 'library' || note.tags.includes('ponder')));
  const kept = open.filter(note => !note.text && note.home === 'library');
  if (old.length) queue.push({ type: 'note', id: `note:${old[day % old.length].id}`, note: old[day % old.length] });
  if (kept.length) queue.push({ type: 'kept', id: `kept:${kept[day % kept.length].id}`, note: kept[day % kept.length] });
  if (queue.length < limit && old.length > 1) {
    const next = old[(day + 1) % old.length];
    if (!queue.some(entry => entry.note?.id === next.id)) queue.push({ type: 'note', id: `note:${next.id}`, note: next });
  }
  return queue.slice(0, limit);
}

// Mirrors Feason's schedule so a grade can say when the verse returns.
export function gradePreview(card) {
  const reps = card.reps || 0, interval = card.interval_days || 0, ease = card.ease || 2.5;
  const days = {
    again: 0,
    hard: reps === 0 ? 1 : Math.max(1, Math.round(interval * 1.2)),
    good: reps === 0 ? 1 : reps === 1 ? 6 : Math.round(interval * ease),
    easy: reps === 0 ? 2 : reps === 1 ? 8 : Math.round(interval * (ease + 0.1) * 1.3),
  };
  const label = n => n === 0 ? 'today' : n === 1 ? '1 day' : n < 14 ? `${n} days` : n < 60 ? `${Math.round(n / 7)} weeks` : `${Math.round(n / 30)} months`;
  return Object.fromEntries(Object.entries(days).map(([grade, n]) => [grade, label(n)]));
}

// Words of the verse the attempt left out, for the dotted marks in Ponder.
export function recallGaps(attempt, expected) {
  const said = new Set(String(attempt).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  return String(expected).split(/(\s+)/).map(part => {
    const word = part.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join('') || '';
    return { text: part, missed: Boolean(word) && said.size > 0 && !said.has(word) };
  });
}

export function mappingPoint(draft) {
  const text = String(draft.text || '').trim();
  if (!text) throw new Error('Write the point first.');
  const title = String(draft.title || '').trim() || text.split(/(?<=[.?!])\s/).at(-1) || text;
  return { id: crypto.randomUUID(), title: title.slice(0, 120), detail: text.slice(0, 10_000), kind: KINDS.includes(draft.kind) ? draft.kind : suggestKind(text), source: safeWebUrl(draft.context?.url), createdAt: new Date().toISOString() };
}
