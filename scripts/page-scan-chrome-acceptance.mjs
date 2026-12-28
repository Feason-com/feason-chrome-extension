// Isolated real-MV3 regression: load the exact packaged extension, use only
// synthetic pages/accounts, and exercise the production worker message path.
// Run with preinstalled Playwright and Chrome for Testing; no real requests.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const scratch = await mkdtemp(join(tmpdir(), 'feason-page-scan-qa-'));
let context;
try {
  const extension = join(scratch, 'extension');
  const archive = join(scratch, 'extension.zip');
  await mkdir(extension);
  execFileSync(process.execPath, ['scripts/package-chrome-extension.mjs', archive]);
  execFileSync('unzip', ['-q', archive, '-d', extension]);
  context = await chromium.launchPersistentContext(join(scratch, 'profile'), {
    channel: process.env.BROWSER_CHANNEL || 'chromium', headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--proxy-server=127.0.0.1:9', '--disable-background-networking', '--no-first-run', '--disable-sync'],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 8000 });
  const id = new URL(worker.url()).hostname;
  const text = 'Synthetic hope and faith. Read John 15:5 and Hebrews 6:19.';
  const requests = [];
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.protocol === 'chrome-extension:') return route.continue();
    if (url.origin === 'https://www.feason.com' && url.pathname.startsWith('/api/')) {
      requests.push({ method: request.method(), path: url.pathname, body: request.postData() });
      return route.fulfill({ json: url.pathname === '/api/extension/account' ? { id: 'synthetic-scan-account' } : { items: [], notes: [], lectures: [] } });
    }
    if (url.pathname === '/synthetic-page-scan' && ['https://www.feason.com', 'https://example.com'].includes(url.origin)) {
      return route.fulfill({ contentType: 'text/html', body: `<title>Fixture</title><p id="fixture">${text}</p>` });
    }
    return route.abort();
  });
  const ui = await context.newPage();
  await ui.goto(`chrome-extension://${id}/app.html?surface=tab`);
  const binding = await ui.evaluate(async () => {
    await chrome.storage.local.set({ feasonAuthToken: 'synthetic-scan-token' });
    const response = await chrome.runtime.sendMessage({ type: 'feason:account' });
    if (!response.ok) throw Error('Synthetic account failed');
    return response.data;
  });
  async function scan(read) {
    return ui.evaluate(async ({ read, binding }) => {
      const response = await chrome.runtime.sendMessage({ type: 'feason:context', read, pen: read, binding });
      if (!response.ok) throw Error(response.error || 'Context failed');
      return response.data;
    }, { read, binding });
  }
  // The manifest already permits the Feason origin. All traffic is intercepted
  // with a fixture, so no new permission, real account or live page is used.
  const web = await context.newPage();
  await web.goto('https://www.feason.com/synthetic-page-scan');
  await web.bringToFront();
  const before = await scan(false);
  assert.equal(before.readable, false);
  assert.deepEqual(before.references, []);
  assert.equal(await web.locator('feason-pen').count(), 0);
  const after = await scan(true);
  assert.equal(after.readable, true);
  assert.ok(after.references.includes('John 15:5'), 'Worker must return the reference discovered in a real page');
  assert.ok(after.references.includes('Hebrews 6:19'));
  assert.ok(after.themes.includes('hope'));
  assert.equal(await web.locator('feason-pen').count(), 1, 'Worker must inject the on-page pen');
  assert.equal(await web.locator('#feason-reference-style').count(), 1);
  await scan(true);
  assert.equal(await web.locator('feason-pen').count(), 1, 'Repeated scans must not duplicate the pen');
  // On a non-granted origin the same request must not expand access.
  await web.goto('https://example.com/synthetic-page-scan');
  await web.bringToFront();
  const denied = await scan(true);
  assert.equal(denied.readable, false);
  assert.deepEqual(denied.references, []);
  assert.equal(await web.locator('feason-pen').count(), 0);
  assert.ok(requests.every(r => r.method === 'GET' && !JSON.stringify(r).includes(text)), 'Scan must not send the page body or write data');
  console.log('Real packaged MV3: explicit scan, two references, themes, pen injection, no duplicate pen, ungranted origin denied, no page body sent.');
} finally {
  await context?.close();
  await rm(scratch, { recursive: true, force: true });
}
