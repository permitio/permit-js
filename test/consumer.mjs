import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Extract below node_modules, where the fixture finds the types it needs from the SDK's own
// development tools. It resolves @permitio/permit-js from the packed archive, never from src.
const fixture = mkdtempSync(resolve('node_modules/.consumer-'));
try {
  const archive = process.env.PERMIT_JS_ARCHIVE
    ? resolve(process.env.PERMIT_JS_ARCHIVE)
    : join(fixture, 'permit-js.tgz');
  if (!process.env.PERMIT_JS_ARCHIVE) {
    execFileSync('pnpm', ['pack', '--ignore-scripts', '--out', archive], { stdio: 'inherit' });
  }
  const files = [
    'package/LICENSE',
    'package/README.md',
    'package/package.json',
    'package/dist/index.js',
    'package/dist/index.cjs',
    'package/dist/index.d.ts',
    'package/dist/index.d.cts',
  ];
  const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(entries.toSorted(), files.toSorted(), 'Unexpected package contents');
  const sdk = join(fixture, 'node_modules/@permitio/permit-js');
  mkdirSync(join(sdk, 'dist'), { recursive: true });
  for (const file of files) {
    writeFileSync(
      join(sdk, file.slice('package/'.length)),
      execFileSync('tar', ['-xOzf', archive, file]),
    );
  }
  const manifest = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies, undefined, 'The package must not install other packages');
  assert.equal(manifest.engines, undefined, 'The package runs in a browser, whatever the Node');
  writeFileSync(
    join(fixture, 'package.json'),
    JSON.stringify({ name: 'test-consumer', type: 'module' }),
  );
  cpSync('test/consumer', fixture, { recursive: true });
  const commandOptions = { cwd: fixture, stdio: 'inherit', timeout: 30_000 };
  execFileSync('tsc', ['-p', 'tsconfig.json'], commandOptions);
  execFileSync(process.execPath, ['check.mjs'], commandOptions);
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
