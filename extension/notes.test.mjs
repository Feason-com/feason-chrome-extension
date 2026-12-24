import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { suggestKind, noticed, anchorChoices, defaultAnchor, homesFor, notePayload, classifySeek, ponderQueue, gradePreview, recallGaps, fromLibrary, fromScripture, fromLecture, matchesTerms, mappingPoint, FILTERS } from './notes.mjs';
import { sealEntry, openEntry, carriedBody } from './journal.mjs';

const books = JSON.parse(readFileSync(new URL('./books.json', import.meta.url), 'utf8'));
const page = { url: 'https://example.com/essay?utm=1#top', title: 'The quiet work of hope' };

describe('a note takes the shape of what it is written on', () => {
  it('suggests a kind from the words and never overrides a plain reflection', () => {
    expect(suggestKind('What if returning is the hope?')).toBe('question');
    expect(suggestKind('Bring this essay to Thursday group.')).toBe('action');
    expect(suggestKind('The anchor holds because of where it is set.')).toBe('reflection');
  });

  it('notices references and themes on the device', () => {
    expect(noticed('Paul, in Romans 5:3–5, and Hebrews 6:19 on hope and prayer.', books)).toEqual({ references: ['Romans 5:3–5', 'Hebrews 6:19'], themes: ['hope', 'prayer'] });
  });

  it('chooses the anchor and the home from the page, and offers the sealed rooms everywhere', () => {
    const passage = { ...page, quote: 'Hope is not a mood we wait for.' };
    expect(anchorChoices(passage).map(choice => choice.type)).toEqual(['passage', 'page', 'none']);
    expect(defaultAnchor(passage)).toBe('passage');
    expect(homesFor('passage', passage, books)).toEqual(['library', 'journal', 'mapping']);
    expect(homesFor('verse', { ...page, reference: 'Hebrews 6:19' }, books)[0]).toBe('scripture');
    expect(homesFor('verse', { reference: 'Hebrews 6' }, books)).toEqual(['journal', 'mapping']);
    const talk = { url: 'https://www.youtube.com/watch?v=abcdefghijk&list=x', mediaSeconds: 761 };
    expect(defaultAnchor(talk)).toBe('moment');
    expect(homesFor('moment', talk, books)[0]).toBe('lecture');
    expect(homesFor('none', {}, books)).toEqual(['journal', 'mapping']);
  });

  it('writes each home with its own bounded contract', () => {
    const quote = 'Hope is not a mood we wait for.';
    const library = notePayload({ home: 'library', anchor: 'passage', kind: 'question', text: ' What if? ', context: { ...page, quote, locator: { exact: quote, prefix: 'a', suffix: 'b' }, reference: 'Romans 5:3–5' } }, books);
    expect(library).toEqual({ home: 'library', path: '/api/reading-inbox', body: { kind: 'page', url: 'https://example.com/essay?utm=1', title: page.title, note: 'What if?', tags: ['question', 'ponder'], quote, locator: { exact: quote, prefix: 'a', suffix: 'b' }, reference: 'Romans 5:3–5' } });
    expect(notePayload({ home: 'library', anchor: 'page', text: '', ponder: false, context: page }, books).body).toEqual({ kind: 'page', url: 'https://example.com/essay?utm=1', title: page.title, note: '', tags: [] });
    expect(notePayload({ home: 'scripture', text: 'Set, not gripped.', context: { reference: 'Hebrews 6:19' } }, books).body).toEqual({ book: 58, chapter: 6, verse: 19, content: 'Set, not gripped.', label: 'From Chrome' });
    expect(notePayload({ home: 'lecture', text: 'Promise, oath, anchor.', context: { url: 'https://youtu.be/abcdefghijk', title: 'An anchor', mediaSeconds: 252.9 } }, books).body).toEqual({ videoId: 'abcdefghijk', videoTitle: 'An anchor', t: 252, text: 'Promise, oath, anchor.' });
    expect(() => notePayload({ home: 'scripture', text: 'x', context: { reference: 'Hebrews 6' } }, books)).toThrow(/single verse/);
    expect(() => notePayload({ home: 'library', text: 'x', context: { url: 'chrome://settings' } }, books)).toThrow(/public page/);
    expect(() => notePayload({ home: 'journal', text: 'x', context: page }, books)).toThrow();
  });
});

describe('seek, rooms and ponder', () => {
  it('reads a reference, a word, a phrase or a question from one bar', () => {
    expect(classifySeek('John 15:5', books)).toMatchObject({ reference: 'John 15:5', word: '', question: '' });
    expect(classifySeek('λόγος', books)).toMatchObject({ reference: '', word: 'λόγος' });
    expect(classifySeek('? why do we suffer', books)).toMatchObject({ question: 'why do we suffer', word: '', reference: '' });
    expect(classifySeek('returning is the hope', books)).toMatchObject({ reference: '', word: '', question: '', text: 'returning is the hope' });
  });

  it('gives every notebook one card shape that filters and rooms can read', () => {
    const notes = [
      fromLibrary({ id: 'a', kind: 'page', title: 'Essay', url: 'https://example.com/', quote: 'Hope…', note: 'Why?', tags: ['question', 'ponder'], createdAt: '2026-10-01T00:00:00Z' }),
      fromLibrary({ id: 'b', kind: 'page', title: 'Pensées', url: 'https://example.org/', note: '', tags: [], createdAt: '2026-03-01T00:00:00Z' }),
      fromScripture({ id: 'c', book: 43, chapter: 15, verse: 5, note: 'Remain.', tags: [], created_at: '2026-10-01T00:00:00Z' }, books),
      fromLecture({ id: 'd', videoId: 'abcdefghijk', videoTitle: 'Anchor', t: 761, text: 'Abraham waited.', updatedAt: '2026-12-01T00:00:00Z' }),
    ];
    const count = key => notes.filter(FILTERS.find(filter => filter[0] === key)[2]).length;
    expect([count('scripture'), count('talks'), count('pages'), count('questions'), count('kept')]).toEqual([1, 1, 2, 1, 1]);
    expect(notes[2].reference).toBe('John 15:5');
    expect(notes.filter(note => matchesTerms(note, ['hope', 'john 15'])).map(note => note.sourceId)).toEqual(['a', 'c']);

    const queue = ponderQueue({ due: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }], notes, today: new Date('2026-12-24T12:00:00Z') });
    expect(queue.map(entry => entry.type)).toEqual(['recall', 'recall', 'note']);
    const quiet = ponderQueue({ notes, dismissed: ['library:a'], today: new Date('2026-12-24T12:00:00Z') });
    expect(quiet.map(entry => entry.id).sort()).toEqual(['kept:library:b', 'note:lecture:d', 'note:scripture:c']);
  });

  it('previews the schedule Feason will apply and marks the words left out', () => {
    expect(gradePreview({ reps: 2, interval_days: 6, ease: 2.5 })).toEqual({ again: 'today', hard: '7 days', good: '2 weeks', easy: '3 weeks' });
    expect(recallGaps('I am the vine', 'I am the vine. You are the branches.').filter(part => part.missed).map(part => part.text)).toEqual(['You', 'are', 'branches.']);
  });

  it('keeps a mapping point on this device with a bounded title', () => {
    const point = mappingPoint({ text: 'I keep waiting. What if returning is the hope?', context: page });
    expect(point).toMatchObject({ title: 'What if returning is the hope?', kind: 'question', source: 'https://example.com/essay?utm=1#top' });
    expect(() => mappingPoint({ text: ' ' })).toThrow();
  });
});

describe('the sealed room', () => {
  it('seals an entry in Feason’s journal format and opens only with the same secret', async () => {
    const entry = await sealEntry('correct horse', '', `${carriedBody([{ text: 'What if\nreturning is the hope?' }])}Tonight I began.`);
    expect(entry.iv).toBe('');
    expect(entry.encrypted_body).toMatch(/^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/);
    expect(JSON.stringify(entry)).not.toContain('Tonight');
    expect(atob(entry.salt)).toHaveLength(16);
    expect((await openEntry('correct horse', entry)).body).toBe('> What if returning is the hope?\n\nTonight I began.');
    await expect(openEntry('wrong', entry)).rejects.toThrow();
    await expect(sealEntry('', 't', 'b')).rejects.toThrow(/Unlock/);
    await expect(sealEntry('s', 't', '  ')).rejects.toThrow();
  });
});
