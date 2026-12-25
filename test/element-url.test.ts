import { expect, test } from 'vitest';

import { elementUrl } from '#src/element-url';
import { createPageState, type PageState } from '#src/session';
import type { ElementOptions } from '#src/types';
import { DASHED_ENV_ID, ENV_ID } from '#test/support/page';

const MEMBERS: ElementOptions = { element: 'members', envId: ENV_ID };

function newPage(): PageState {
  return createPageState(async () => true);
}

function parametersOf(options: ElementOptions): Record<string, string> {
  const address = new URL(elementUrl(newPage(), options));
  return Object.fromEntries(address.searchParams);
}

// The addresses of the dashboard's Generate Code dialog, with the parameters each element reads.
test.each<[string, Omit<ElementOptions, 'envId'>, string]>([
  [
    'User Management',
    { element: 'user-management_1', darkMode: true, resourceInstanceKey: 'budget' },
    `https://embed.permit.io/user-management_1?envId=${ENV_ID}&darkMode=true&resourceInstanceKey=budget`,
  ],
  [
    'Audit Log',
    { element: 'audit-logs', darkMode: true },
    `https://embed.permit.io/audit-logs?envId=${ENV_ID}&darkMode=true`,
  ],
  [
    'Access Request',
    { element: 'request', tenantKey: 'acme', resourceKey: 'file', resourceInstanceKey: 'budget' },
    `https://embed.permit.io/request?envId=${ENV_ID}&tenantKey=acme&resourceKey=file&resourceInstanceKey=budget`,
  ],
  [
    'Operation Approval',
    { element: 'approval', tenantKey: 'acme', resourceInstanceKey: 'budget' },
    `https://embed.permit.io/approval?envId=${ENV_ID}&tenantKey=acme&resourceInstanceKey=budget`,
  ],
  [
    'Approval Management',
    { element: 'approvals' },
    `https://embed.permit.io/approvals?envId=${ENV_ID}`,
  ],
])('gives the address of %s, without a page', (_name, options, address) => {
  expect(elementUrl(newPage(), { ...options, envId: DASHED_ENV_ID })).toBe(address);
});

test('leaves out darkMode when it is false', () => {
  expect(parametersOf({ ...MEMBERS, darkMode: false })).toEqual({
    envId: ENV_ID,
  });
});

test('an element reads each key as it was given', () => {
  const keys = {
    tenantKey: 'a b+c&envId=other#d',
    resourceKey: '100%25/é',
    resourceInstanceKey: 'file:budget?',
  };

  expect(parametersOf({ ...MEMBERS, ...keys })).toEqual({
    envId: ENV_ID,
    ...keys,
  });
});

test('refuses invalid options', () => {
  expect(() => elementUrl(newPage(), { ...MEMBERS, element: '../login' })).toThrow(
    expect.objectContaining({ code: 'INVALID_OPTIONS' }),
  );
});

test.each([
  ['its own embedUrl', 'https://embed.example.com/'],
  ['an embedUrl with a path', 'http://localhost:3000/embed'],
])('uses %s', (_name, embedUrl) => {
  expect(elementUrl(newPage(), { ...MEMBERS, embedUrl })).toBe(
    `${embedUrl.replace(/\/$/u, '')}/members?envId=${ENV_ID}`,
  );
});

test('uses the embedUrl of the last login, unless it gets one', () => {
  const page = newPage();
  const embedUrl = 'https://embed.example.com';
  page.setDeployment({ embedUrl });

  expect(elementUrl(page, MEMBERS)).toBe(`${embedUrl}/members?envId=${ENV_ID}`);
  expect(elementUrl(page, { ...MEMBERS, embedUrl: 'https://embed.permit.io' })).toBe(
    `https://embed.permit.io/members?envId=${ENV_ID}`,
  );
});
