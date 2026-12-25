import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** The files, by name, that don't compile with the types of this version. */
export function filesWithErrors(files: Readonly<Record<string, string>>): string[] {
  const directory = mkdtempSync(join(tmpdir(), 'permit-js-samples-'));
  try {
    for (const [name, code] of Object.entries(files)) writeFileSync(join(directory, name), code);
    const config = {
      extends: resolve('tsconfig.json'),
      compilerOptions: {
        isolatedDeclarations: false,
        declaration: false,
        // As in an app that a bundler builds.
        module: 'ESNext',
        moduleResolution: 'bundler',
        jsx: 'react-jsx',
        paths: { '@permitio/permit-js': [resolve('src/index.ts')] },
      },
      include: ['*'],
    };
    writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify(config));
    const { stdout } = spawnSync(resolve('node_modules/.bin/tsc'), ['--pretty', 'false'], {
      cwd: directory,
      encoding: 'utf8',
    });
    const errors = stdout.matchAll(/^([^(\n]+)\(\d+,\d+\): error /gmu);
    return [...new Set([...errors].map(([, name = '']) => name))];
  } finally {
    rmSync(directory, { recursive: true });
  }
}
