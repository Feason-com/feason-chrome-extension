import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  ITEM_ID,
  assertCanSubmit,
  compareVersions,
  createStore,
  submit,
} from './submit-to-chrome-web-store.mjs';

const revision = (state, crxVersion) => ({
  state,
  distributionChannels: [{ deployPercentage: 100, crxVersion }],
});
const live = { publishedItemRevisionStatus: revision('PUBLISHED', '1.4.0') };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

// Answers each request from a queue and records what was sent.
function setup(...responses) {
  const fetch = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('Unexpected request');
    return next;
  });
  const store = createStore({ token: 'test-token', publisherId: 'publisher-1', fetch });
  const run = (version = '1.4.1') =>
    submit({ store, archive: Buffer.from('zip'), version, log: () => {}, sleep: async () => {} });
  const calls = () => fetch.mock.calls.map(([url, init]) => `${init.method ?? 'GET'} ${url}`);
  return { fetch, run, calls };
}

const base = `https://chromewebstore.googleapis.com/v2/publishers/publisher-1/items/${ITEM_ID}`;
const uploadUrl = base.replace('/v2/', '/upload/v2/');

describe('Chrome Web Store submission', () => {
  it('targets the item that the manifest key belongs to', () => {
    const { key } = JSON.parse(
      readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8')
    );
    const id = createHash('sha256')
      .update(Buffer.from(key, 'base64'))
      .digest('hex')
      .slice(0, 32)
      .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));
    expect(id).toBe(ITEM_ID);
  });

  it('checks, uploads, then submits, stopping on store warnings', async () => {
    const { fetch, run, calls } = setup(
      json(live),
      json({ uploadState: 'SUCCEEDED', crxVersion: '1.4.1' }),
      json({ state: 'PENDING_REVIEW' })
    );
    await expect(run()).resolves.toEqual({ state: 'PENDING_REVIEW' });
    expect(calls()).toEqual([
      `GET ${base}:fetchStatus`,
      `POST ${uploadUrl}:upload`,
      `POST ${base}:publish`,
    ]);
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
      publishType: 'DEFAULT_PUBLISH',
      blockOnWarnings: true,
    });
    for (const [, init] of fetch.mock.calls) {
      expect(init.headers.Authorization).toBe('Bearer test-token');
    }
  });

  it.each(['IN_PROGRESS', 'UPLOAD_IN_PROGRESS'])('waits for an %s upload', async (uploadState) => {
    const { run, calls } = setup(
      json(live),
      json({ uploadState }),
      json({ ...live, lastAsyncUploadState: 'IN_PROGRESS' }),
      json({ ...live, lastAsyncUploadState: 'SUCCEEDED' }),
      json({ state: 'PENDING_REVIEW' })
    );
    await run();
    expect(calls().at(-1)).toBe(`POST ${base}:publish`);
  });

  it.each([
    ['a failed upload', { uploadState: 'FAILED' }, /ended as FAILED/],
    ['a missing upload state', {}, /ended as unknown/],
    ['a different version', { uploadState: 'SUCCEEDED', crxVersion: '1.3.0' }, /read version 1\.3\.0/],
  ])('does not submit after %s', async (_name, upload, message) => {
    const { run, calls } = setup(json(live), json(upload));
    await expect(run()).rejects.toThrow(message);
    expect(calls()).toHaveLength(2);
  });

  it.each(['PENDING_REVIEW', 'STAGED'])('leaves a %s submission alone', async (state) => {
    const { run, calls } = setup(
      json({ ...live, submittedItemRevisionStatus: revision(state, '1.4.1') })
    );
    await expect(run('1.4.2')).rejects.toThrow(/never cancels/);
    expect(calls()).toHaveLength(1);
  });

  it('allows a new version after a rejection, and refuses old versions and takedowns', () => {
    const rejected = { ...live, submittedItemRevisionStatus: revision('REJECTED', '1.4.1') };
    expect(() => assertCanSubmit(rejected, '1.4.1')).not.toThrow();
    expect(() => assertCanSubmit(live, '1.4.0')).toThrow(/not newer/);
    expect(() => assertCanSubmit({ ...live, takenDown: true }, '1.5.0')).toThrow(/taken/);
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.4', '1.4.0')).toBe(0);
  });

  it('reports the store error without the token', async () => {
    const { run } = setup(json({ error: { message: 'The caller lacks permission' } }, 403));
    const error = await run().catch((reason) => reason);
    expect(error.message).toBe('Status check failed: HTTP 403 The caller lacks permission');
  });

  it('requires a token and a plain publisher ID', () => {
    expect(() => createStore({ publisherId: 'publisher-1' })).toThrow(/CWS_ACCESS_TOKEN/);
    expect(() => createStore({ token: 't', publisherId: '../x' })).toThrow(/CWS_PUBLISHER_ID/);
    expect(() => createStore({ token: 't' })).toThrow(/CWS_PUBLISHER_ID/);
  });
});
