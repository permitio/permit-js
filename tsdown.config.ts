import { defineConfig } from 'tsdown';

/**
 * Turns `export { type A, b }` into `export type { A }; export { b }`. TypeScript older than 4.5
 * can't read the first form, not even with `skipLibCheck`.
 */
function separateTypeExports(code: string): string {
  return code.replace(/^export \{ (?<names>[^}]+) \};$/mu, (_, names: string) => {
    const [types, values] = [/^type /u, /^(?!type )/u].map((kind) =>
      names
        .split(', ')
        .filter((name) => kind.test(name))
        .map((name) => name.replace(/^type /u, ''))
        .join(', '),
    );
    return `export type { ${types} };\nexport { ${values} };`;
  });
}

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  platform: 'neutral',
  target: 'es2019',
  dts: true,
  publint: true,
  attw: { profile: 'strict' },
  outputOptions: {
    plugins: [
      {
        name: 'separate-type-exports',
        renderChunk: (code, { fileName }) =>
          /\.d\.c?ts$/u.test(fileName) ? separateTypeExports(code) : null,
      },
    ],
  },
});
