import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('ships a self-contained extension with every imported module, image, font, and font license', () => {
  const extensionDirectory = dirname(fileURLToPath(import.meta.url));
  const root = resolve(extensionDirectory, '..');
  const scratch = mkdtempSync(join(tmpdir(), 'feason-extension-package-test-'));
  try {
    const archive = join(scratch, 'extension.zip');
    const unpacked = join(scratch, 'unpacked');
    execFileSync(process.execPath, ['scripts/package-chrome-extension.mjs', archive], { cwd: root });
    execFileSync('unzip', ['-q', archive, '-d', unpacked]);
    const manifest = JSON.parse(readFileSync(join(unpacked, 'manifest.json'), 'utf8'));
    const sourceManifest = JSON.parse(readFileSync(join(extensionDirectory, 'manifest.json'), 'utf8'));
    expect(manifest.key).toBe(sourceManifest.key);
    expect(manifest.permissions).toEqual(['activeTab', 'contextMenus', 'identity', 'sidePanel', 'storage', 'scripting']);
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.host_permissions).toEqual(['https://www.feason.com/*']);
    expect(manifest.omnibox.keyword).toBe('feason');
    expect(JSON.parse(readFileSync(join(unpacked, 'books.json'), 'utf8')).find((book: { number: number }) => book.number === 43).slug).toBe('john');
    const queue: string[] = [manifest.background.service_worker, manifest.action.default_popup, manifest.side_panel.default_path.split('?')[0], 'books.json', ...Object.values<string>(manifest.icons)];
    const visited = new Set<string>();
    while (queue.length) {
      const asset = queue.shift()!;
      if (visited.has(asset)) continue;
      visited.add(asset);
      const file = join(unpacked, asset);
      expect(existsSync(file), `Missing runtime asset: ${asset}`).toBe(true);
      if (!/\.(mjs|html|css)$/.test(file)) continue;
      const content = readFileSync(file, 'utf8');
      const patterns = [/\bfrom\s+['"](.+?)['"]/g, /\b(?:src|href)="(.+?)"/g, /\burl\(["']?([^"')]+)["']?\)/g];
      for (const pattern of patterns) for (const match of content.matchAll(pattern)) {
        if (match[1].startsWith('http')) throw new Error(`Remote runtime asset: ${match[1]}`);
        queue.push(join(dirname(asset), match[1]));
      }
    }
    expect(visited.size).toBeGreaterThan(12);
    for (const font of ['cormorant-garamond', 'dm-sans', 'eb-garamond']) {
      expect(existsSync(join(unpacked, 'fonts', `${font}-LICENSE.txt`))).toBe(true);
    }
    const files = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' });
    expect(files).not.toMatch(/test\.|STORE_LISTING|node_modules|\.env/);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

it('uses only static imports in the MV3 service worker module graph', () => {
  const directory = dirname(fileURLToPath(import.meta.url));
  const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  const queue = [join(directory, manifest.background.service_worker)];
  const visited = new Set<string>();
  while (queue.length) {
    const file = queue.shift()!;
    if (visited.has(file)) continue;
    visited.add(file);
    const content = readFileSync(file, 'utf8');
    // Chrome's extension service workers do not support dynamic import.
    expect(content, `Unsupported dynamic import in ${file}`).not.toMatch(/\bimport\s*\(/);
    for (const match of content.matchAll(/\bfrom\s+['"](\.[^'"]+)['"]/g)) {
      queue.push(resolve(dirname(file), match[1]));
    }
    for (const match of content.matchAll(/\bimport\s*['"](\.[^'"]+)['"]/g)) {
      queue.push(resolve(dirname(file), match[1]));
    }
  }
  expect(visited.has(join(directory, 'notes.mjs'))).toBe(true);
});
