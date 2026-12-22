// Uploads a packaged release to the existing Chrome Web Store item and submits
// it for review through the Chrome Web Store API v2.
//
//   node scripts/submit-to-chrome-web-store.mjs status
//   node scripts/submit-to-chrome-web-store.mjs submit <package.zip> <version>
//
// CWS_ACCESS_TOKEN and CWS_PUBLISHER_ID come from the release workflow. The
// token is short-lived and is never printed. See docs/chrome-web-store-release.md.
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ITEM_ID = 'omkblpgeonilpgkdgieiingkigkhhfhn';
const API = 'https://chromewebstore.googleapis.com';
const POLL_INTERVAL_MS = 5_000;
const POLL_ATTEMPTS = 60;

// Google documents both spellings for an upload that is still processing.
const UPLOADING = new Set(['IN_PROGRESS', 'UPLOAD_IN_PROGRESS']);

export function compareVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

const versionsOf = (revision) =>
  (revision?.distributionChannels ?? [])
    .map((channel) => channel.crxVersion)
    .filter(Boolean);

const describe = (revision) =>
  revision
    ? `${versionsOf(revision).join(', ') || 'unknown version'} (${revision.state})`
    : 'none';

export function describeStatus(status) {
  const lines = [
    `Published: ${describe(status.publishedItemRevisionStatus)}`,
    `Submitted: ${describe(status.submittedItemRevisionStatus)}`,
  ];
  if (status.warned) lines.push('Warning: the store has warned this item.');
  if (status.takenDown) lines.push('Warning: the store has taken this item down.');
  return lines;
}

export function createStore({ token, publisherId, fetch = globalThis.fetch }) {
  if (!token) throw new Error('CWS_ACCESS_TOKEN is not set.');
  if (!/^[A-Za-z0-9-]+$/.test(publisherId ?? '')) {
    throw new Error('CWS_PUBLISHER_ID is missing or malformed.');
  }
  const name = `publishers/${publisherId}/items/${ITEM_ID}`;

  async function call(action, url, init = {}) {
    const response = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
    const text = await response.text();
    let body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      // An HTML or empty error page; the status code below still explains it.
    }
    if (!response.ok) {
      const details = body.error?.details
        ? ` ${JSON.stringify(body.error.details).slice(0, 2_000)}`
        : '';
      throw new Error(
        `${action} failed: HTTP ${response.status} ${body.error?.message ?? ''}${details}`.trim()
      );
    }
    return body;
  }

  return {
    status: () => call('Status check', `${API}/v2/${name}:fetchStatus`),
    upload: (archive) =>
      call('Upload', `${API}/upload/v2/${name}:upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: archive,
      }),
    publish: () =>
      call('Submission', `${API}/v2/${name}:publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Stop on any store warning instead of submitting past it.
        body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH', blockOnWarnings: true }),
      }),
  };
}

export function assertCanSubmit(status, version) {
  if (status.takenDown) {
    throw new Error('The store has taken this item down. Resolve that in the dashboard first.');
  }
  const submitted = status.submittedItemRevisionStatus;
  if (submitted?.state === 'PENDING_REVIEW' || submitted?.state === 'STAGED') {
    throw new Error(
      `${describe(submitted)} is already with the store. This script never cancels or replaces a submission.`
    );
  }
  for (const published of versionsOf(status.publishedItemRevisionStatus)) {
    if (compareVersions(version, published) <= 0) {
      throw new Error(`${version} is not newer than the published ${published}.`);
    }
  }
}

export async function submit({
  store,
  archive,
  version,
  log = console.log,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
}) {
  const before = await store.status();
  describeStatus(before).forEach((line) => log(line));
  assertCanSubmit(before, version);

  const upload = await store.upload(archive);
  let state = upload.uploadState;
  for (let attempt = 0; UPLOADING.has(state) && attempt < POLL_ATTEMPTS; attempt += 1) {
    await sleep(POLL_INTERVAL_MS);
    state = (await store.status()).lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') {
    throw new Error(`The upload ended as ${state ?? 'unknown'}. Nothing was submitted.`);
  }
  if (upload.crxVersion && upload.crxVersion !== version) {
    throw new Error(
      `The store read version ${upload.crxVersion}, not ${version}. Nothing was submitted.`
    );
  }
  log(`Uploaded ${version}.`);

  const submission = await store.publish();
  log(`Submitted ${version}. Store state: ${submission.state}.`);
  return submission;
}

async function main([command, archivePath, version]) {
  const lines = [];
  const log = (line) => {
    lines.push(line);
    console.log(line);
  };
  const store = createStore({
    token: process.env.CWS_ACCESS_TOKEN,
    publisherId: process.env.CWS_PUBLISHER_ID,
  });

  try {
    if (command === 'status') {
      describeStatus(await store.status()).forEach((line) => log(line));
    } else if (command === 'submit' && archivePath && /^\d+(\.\d+){1,3}$/.test(version ?? '')) {
      await submit({ store, archive: readFileSync(archivePath), version, log });
    } else {
      throw new Error('Usage: submit-to-chrome-web-store.mjs status | submit <package.zip> <version>');
    }
  } finally {
    if (process.env.GITHUB_STEP_SUMMARY && lines.length) {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `${lines.map((line) => `- ${line}`).join('\n')}\n`
      );
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`::error::${error.message.replace(/\r?\n/g, ' ')}`);
    process.exitCode = 1;
  });
}
