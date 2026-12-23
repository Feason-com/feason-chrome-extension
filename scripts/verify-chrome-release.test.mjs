import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { verifyRelease } from './verify-chrome-release.mjs';
const sha = 'a'.repeat(40);
const valid = { env: { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: sha, REQUESTED_SHA: sha, REQUESTED_VERSION: '1.4.1' }, checkedOutSha: sha, manifestVersion: '1.4.1', packageVersion: '1.4.1' };
const w = readFileSync(new URL('../.github/workflows/release-chrome-web-store.yml', import.meta.url), 'utf8');
const docs = readFileSync(new URL('../docs/chrome-web-store-release.md', import.meta.url), 'utf8');
describe('trusted main release', () => {
  it('accepts only the exact explicitly requested reviewed version and SHA', () => {
    expect(verifyRelease(valid)).toEqual({ sha, version: '1.4.1' });
  });
  it.each([
    { GITHUB_EVENT_NAME: 'push' }, { GITHUB_REF: 'refs/tags/v1.4.1' }, { GITHUB_REF: 'refs/heads/unreviewed' },
    { REQUESTED_SHA: '' }, { REQUESTED_SHA: 'b'.repeat(40) }, { GITHUB_SHA: 'b'.repeat(40) },
    { REQUESTED_VERSION: '' }, { REQUESTED_VERSION: '1.4.2' }, { REQUESTED_VERSION: '1.4.1; false' },
  ])('rejects a wrong event, ref, SHA or version: %j', (override) => {
    expect(() => verifyRelease({ ...valid, env: { ...valid.env, ...override } })).toThrow();
  });
  it('rejects an inconsistent checkout, manifest or package', () => {
    for (const override of [{ checkedOutSha: 'b'.repeat(40) }, { manifestVersion: '1.4.2' }, { packageVersion: '1.4.2' }]) {
      expect(() => verifyRelease({ ...valid, ...override })).toThrow();
    }
  });
  it('never runs from a tag or automatic push and defaults to status', () => {
    expect(w).not.toMatch(/^  push:/m);
    expect(w).toMatch(/default: status/);
    expect(w.match(/github\.ref == 'refs\/heads\/main'/g)).toHaveLength(2);
    expect(w).toMatch(/inputs\.operation == 'submit' && needs\.verify\.result == 'success'/);
    expect(w).toMatch(/inputs\.operation == 'status' && needs\.verify\.result == 'skipped'/);
    expect(w.indexOf('Recheck exact submitted source before authentication')).toBeLessThan(w.indexOf('Get a short-lived store token'));
  });
  it('documents Google-side trust in the exact workflow and protected main, never a wildcard tag', () => {
    expect(docs).toContain("assertion.ref == 'refs/heads/main'");
    expect(docs).toContain("assertion.event_name == 'workflow_dispatch'");
    expect(docs).toContain("assertion.workflow_ref == 'Feason-com/feason-chrome-extension/.github/workflows/release-chrome-web-store.yml@refs/heads/main'");
    expect(docs).not.toContain("assertion.ref.startsWith('refs/tags/v')");
  });
});
