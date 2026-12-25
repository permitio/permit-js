import { expect } from '@playwright/test';

import { approve, login, logins, received, test } from '#e2e/fixtures';
import { APP, APPROVE, json, type Reply } from '#e2e/stand-in';

const route = `POST ${APPROVE}`;

test.beforeEach(({ page }) => page.goto(APP));

test('approve sends the token to Permit and gives its answer', async ({ page, standIn }) => {
  expect(await approve(page, standIn)).toEqual({
    value: { key: 'alice', email: 'alice@example.test' },
  });
  expect(standIn.requests).toEqual([route]);
  expect(JSON.parse(standIn.received[0]?.body ?? '')).toMatchObject({
    email: 'alice@example.test',
  });
});

test('a refused approve rejects with the status and the reason', async ({ page, standIn }) => {
  for (const status of [400, 401, 403, 404, 422]) {
    const detail = `The reason for ${status}`;
    standIn.once(route, json({ detail }, status));
    expect(await approve(page, standIn)).toEqual({
      rejected: { name: 'ApproveError', message: expect.stringContaining(detail), status, detail },
    });
  }
  expect(standIn.requests).toHaveLength(5);
});

const unanswered = {
  rejected: { name: 'ApproveError', message: 'Error while trying to approve invite' },
};

test('a lost connection rejects approve at once, without a status', async ({ page, standIn }) => {
  standIn.once(route, 'drop');
  expect(await approve(page, standIn)).toEqual(unanswered);
  expect(standIn.requests).toEqual([route]);
});

test('approve ends after 10 seconds without an answer', async ({ page, standIn }) => {
  standIn.once(route, 'never');
  const attempt = approve(page, standIn);
  await received(standIn, route);
  await page.clock.fastForward(10_000);
  expect(await attempt).toEqual(unanswered);
  expect(standIn.requests).toEqual([route]);
});

test('approve ends after 10 seconds when the answer stops halfway', async ({ page, standIn }) => {
  const half: Reply = { headers: { 'content-type': 'application/json' }, body: '{"key":' };
  standIn.once(route, { ...half, unfinished: true });
  const headers = page.waitForResponse(APPROVE);
  const attempt = approve(page, standIn);
  await headers;
  await page.clock.fastForward(10_000);
  expect(await attempt).toEqual(unanswered);
});

test('the SDK sends JSON and asks for JSON', async ({ page, standIn }) => {
  await approve(page, standIn);
  await login(page, 'bearer', logins.bearer(standIn));
  const requests = standIn.received.filter(({ route: sent }) => sent.startsWith('POST'));
  expect(requests).toHaveLength(2);
  for (const { headers } of requests) {
    expect(headers).toMatchObject({
      accept: 'application/json',
      'content-type': 'application/json',
    });
  }
});
