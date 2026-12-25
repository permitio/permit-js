import { expect } from '@playwright/test';

import { approve, received, test } from '#e2e/fixtures';
import { APP, APPROVE, APPROVED, json, redirect, type Reply } from '#e2e/stand-in';

const route = `POST ${APPROVE}`;

test.beforeEach(({ page }) => page.goto(APP));

test('approve sends the token to Permit and gives its answer', async ({ page, standIn }) => {
  expect(await approve(page, standIn)).toEqual({
    value: { ...APPROVED, key: 'alice', email: 'alice@example.test' },
  });
  expect(standIn.requests).toEqual([route]);
  expect(JSON.parse(standIn.received[0]?.body ?? '')).toEqual({ email: 'alice@example.test' });
});

test('a refused approve rejects with the status and the reason', async ({ page, standIn }) => {
  const detail = 'This token cannot approve this invite';
  standIn.once(route, json({ detail }, 403));
  expect(await approve(page, standIn)).toEqual({
    rejected: {
      name: 'ApproveError',
      code: 'APPROVE_REFUSED',
      message: detail,
      status: 403,
      detail,
    },
  });
});

/** The outcome of an approve() that got no whole answer, so it has no status. */
function unanswered(code: string): object {
  return { rejected: { name: 'ApproveError', code, message: expect.any(String) } };
}

for (const [name, reply] of [
  ['a lost connection', 'drop'],
  ['a redirect', redirect(`${APP}/login`)],
] as const) {
  test(`${name} rejects approve at once, without a status`, async ({ page, standIn }) => {
    standIn.once(route, reply);
    expect(await approve(page, standIn)).toEqual(unanswered('REQUEST_FAILED'));
    expect(standIn.requests).toEqual([route]);
  });
}

test('approve ends after 10 seconds without an answer', async ({ page, standIn }) => {
  standIn.once(route, 'never');
  const attempt = approve(page, standIn);
  await received(standIn, route);
  await page.clock.fastForward(10_000);
  expect(await attempt).toEqual(unanswered('TIMEOUT'));
  expect(standIn.requests).toEqual([route]);
});

test('approve ends after 10 seconds when the answer stops halfway', async ({ page, standIn }) => {
  const half: Reply = { headers: { 'content-type': 'application/json' }, body: '{"key":' };
  standIn.once(route, { ...half, unfinished: true });
  const headers = page.waitForResponse(APPROVE);
  const attempt = approve(page, standIn);
  await headers;
  await page.clock.fastForward(10_000);
  expect(await attempt).toEqual(unanswered('TIMEOUT'));
});
