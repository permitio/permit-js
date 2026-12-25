import { readFileSync } from 'node:fs';

import { expect, test } from 'vitest';

import { filesWithErrors } from '#test/support/samples';

// What the samples use of each framework, so that this package doesn't have to install them.
const FRAMEWORKS = `
declare module 'react' {
  export function useEffect(effect: () => (() => void) | undefined, deps: unknown[]): void;
  export function useRef<T>(value: null): { current: T | null };
}
declare module 'react/jsx-runtime' {
  export namespace JSX {
    interface IntrinsicElements {
      div: { ref: { current: HTMLDivElement | null }; style: { height: number } };
    }
  }
}
declare module 'vue' {
  export function useTemplateRef<T>(name: string): { readonly value: T | null };
  export function watchEffect(effect: (onCleanup: (clean: () => void) => void) => void): void;
}
declare function defineProps<T>(): T;
declare function $props<T>(): T;
`;

/** The code of a sample, with the expression that a Svelte template attaches. */
function codeOf(language: string, text: string): string {
  if (language !== 'vue' && language !== 'svelte') return text;
  const [, afterTag = ''] = text.split(' lang="ts">');
  const [script = ''] = afterTag.split('</script>');
  const attached = /\{@attach (.*)\}>/u.exec(text)?.[1];
  return attached === undefined
    ? script
    : `${script}\nexport const attach: (container: HTMLDivElement) => () => void = ${attached};`;
}

test('every sample in the README compiles', () => {
  const readme = readFileSync('README.md', 'utf8');
  const samples = [...readme.matchAll(/^```(\w+)\n(.*?)^```$/gmsu)]
    .map(([, language = '', text = '']) => ({ language, text }))
    .filter(({ language }) => !['sh', 'html'].includes(language));
  const files = samples.map(({ language, text }, index): [string, string] => {
    const name = /^\/\/ ([\w-]+\.ts)$/mu.exec(text)?.[1];
    const extension = language === 'tsx' ? 'tsx' : 'ts';
    return [name ?? `${language}-${index}.${extension}`, codeOf(language, text)];
  });

  expect(new Set(samples.map(({ language }) => language))).toEqual(
    new Set(['ts', 'tsx', 'vue', 'svelte']),
  );
  expect(
    filesWithErrors({
      ...Object.fromEntries(files),
      'frameworks.d.ts': FRAMEWORKS,
      'wrong.ts': "import permit from '@permitio/permit-js';\npermit.login();\n",
    }),
  ).toEqual(['wrong.ts']);
});
