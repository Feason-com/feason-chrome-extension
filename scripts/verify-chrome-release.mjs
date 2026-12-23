import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Authentication is restricted separately by Google to the protected main
// dispatch and exact workflow ref. This is defense in depth for release intent.
export function verifyRelease({ env, checkedOutSha, manifestVersion, packageVersion }) {
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('Only a workflow dispatch on protected main may submit.');
  }
  const sha = env.REQUESTED_SHA ?? '';
  const version = env.REQUESTED_VERSION ?? '';
  if (!/^[0-9a-f]{40}$/.test(sha) || sha !== env.GITHUB_SHA || sha !== checkedOutSha) {
    throw new Error('The explicitly requested SHA must match the reviewed main dispatch and checkout.');
  }
  if (!/^\d+\.\d+\.\d+$/.test(version) || version !== manifestVersion || version !== packageVersion) {
    throw new Error('The requested version must match the manifest and package version.');
  }
  return { sha, version };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const checkedOutSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const manifestVersion = JSON.parse(readFileSync('extension/manifest.json', 'utf8')).version;
    const packageVersion = JSON.parse(readFileSync('package.json', 'utf8')).version;
    const { sha, version } = verifyRelease({ env: process.env, checkedOutSha, manifestVersion, packageVersion });
    console.log(`Verified ${version} at reviewed main dispatch ${sha}.`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
