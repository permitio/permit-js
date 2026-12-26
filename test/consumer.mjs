import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';

import { build as buildWithEsbuild } from 'esbuild';
import { build as buildWithVite } from 'vite';
import webpack from 'webpack';

const GZIP_LIMIT = 6800;
const FILES = [
  'LICENSE',
  'MIGRATION.md',
  'README.md',
  'dist/index.cjs',
  'dist/index.d.cts',
  'dist/index.d.ts',
  'dist/index.js',
  'package.json',
  'skills/permit-js-1-migration/SKILL.md',
];

// An app outside of this repository can use only the packed SDK, not our development tools.
const temporary = realpathSync(tmpdir());
const app = mkdtempSync(join(temporary, 'permit-js-consumer-'));
const sdk = join(app, 'node_modules/@permitio/permit-js');

function run(command, ...args) {
  execFileSync(command, args, { cwd: app, stdio: 'inherit', timeout: 60_000 });
}

/** Loads files of the app in one process and uses the SDK that each of them got. */
function check(...files) {
  // Jest's default setup can't load an ES module with require(). With this flag, nor can Node.js.
  run(process.execPath, '--no-experimental-require-module', 'check.mjs', ...files);
}

/** Bundles a file of the app with the defaults of each bundler. */
async function bundle(entry) {
  const outputs = ['vite', 'esbuild', 'webpack'].map((bundler) => `${bundler}-${entry}.mjs`);
  const [vite, esbuild, webpacked] = outputs;
  await buildWithVite({
    root: app,
    configFile: false,
    logLevel: 'warn',
    build: { emptyOutDir: false, lib: { entry, formats: ['es'], fileName: () => vite } },
  });
  await buildWithEsbuild({
    absWorkingDir: app,
    entryPoints: [entry],
    outfile: `dist/${esbuild}`,
    bundle: true,
    minify: true,
    format: 'esm',
  });
  const stats = await promisify(webpack)({
    mode: 'production',
    context: app,
    entry: `./${entry}`,
    output: { path: join(app, 'dist'), filename: webpacked },
  });
  assert.ok(!stats.hasErrors(), stats.toString());
  return outputs.map((file) => `dist/${file}`);
}

try {
  const archive = resolve(process.env.PERMIT_JS_ARCHIVE ?? join(app, 'permit-js.tgz'));
  if (!process.env.PERMIT_JS_ARCHIVE) {
    execFileSync('pnpm', ['pack', '--ignore-scripts', '--out', archive], { stdio: 'inherit' });
  }
  const list = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' });
  const packed = list.trim().split('\n');
  assert.deepEqual(
    packed.toSorted(),
    FILES.map((file) => `package/${file}`),
  );
  cpSync('test/consumer', app, { recursive: true });
  mkdirSync(sdk, { recursive: true });
  run('tar', '-xzf', archive, '-C', sdk, '--strip-components=1');

  const manifest = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8'));
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'engines']) {
    assert.equal(manifest[field], undefined, `This package must not have ${field}`);
  }

  for (const file of ['dist/index.d.ts', 'dist/index.d.cts']) {
    const { status } = spawnSync('diff', ['-u', 'api/index.d.ts', join(sdk, file)], {
      stdio: 'inherit',
    });
    const hint = 'If this change is intended, run: cp dist/index.d.ts api/index.d.ts';
    assert.equal(status, 0, `The public types in ${file} changed. ${hint}`);
  }
  run('tsc');

  // Older build tools must be able to read the code and the types. Webpack 4 stops at ES2019.
  run('acorn', '--ecma2019', '--silent', '--module', join(sdk, 'dist/index.js'));
  run('acorn', '--ecma2019', '--silent', join(sdk, 'dist/index.cjs'));
  run(
    process.execPath,
    resolve('node_modules/typescript-4.3/bin/tsc'),
    '-p',
    'old-typescript.json',
  );

  const entries = ['import.js', 'require.cjs'];
  for (const entry of entries) {
    for (const file of [entry, ...(await bundle(entry))]) check(file);
  }
  check(...entries);

  const size = gzipSync(readFileSync(join(app, 'dist/esbuild-import.js.mjs'))).length;
  console.log(`The SDK adds ${size} bytes to an app, minified and gzipped.`);
  assert.ok(size <= GZIP_LIMIT, `The limit is ${GZIP_LIMIT} bytes.`);
} finally {
  rmSync(app, { recursive: true, force: true });
}
