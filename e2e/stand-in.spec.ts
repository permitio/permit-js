import { expect } from '@playwright/test';

import { test } from '#e2e/fixtures';
import { API, APP } from '#e2e/stand-in';

test.beforeEach(({ page }) => page.goto(APP));

// Every test ends with a check that `problems` is empty. These tests show that it can fill.
test('a printed secret is a problem, however deep it is', async ({ page, standIn }) => {
  const token = standIn.credential('alice', 'token');
  await page.evaluate((value) => {
    console.error({ outer: { headers: new Headers({ authorization: `Bearer ${value}` }) } });
    console.info(value);
  }, token);
  await expect
    .poll(() => [...standIn.problems].toSorted())
    .toEqual([
      'console.error shows a token',
      'console.info shows a token',
      'the console shows a token',
    ]);
  standIn.problems.clear();
});

test('an uncaught error is a problem, and a secret in it another', async ({ page, standIn }) => {
  const token = standIn.credential('alice', 'token');
  await page.evaluate((value) => {
    void Promise.reject(new Error(`failed with ${value}`));
  }, token);
  await expect
    .poll(() => [...standIn.problems].toSorted())
    .toEqual(['an uncaught error', 'an uncaught error shows a token']);
  standIn.problems.clear();
});

test('a request that no test expects is a problem', async ({ page, standIn }) => {
  await page.evaluate(
    (urls) => Promise.allSettled(urls.map((url) => fetch(url, { mode: 'no-cors' }))),
    [`${API}/v2/unknown?token=secret`, 'https://example.com/?token=secret'],
  );
  expect([...standIn.problems].toSorted()).toEqual([
    `unexpected request GET ${API}/v2/unknown`,
    'unexpected request to example.com:443',
  ]);
  standIn.problems.clear();
});
