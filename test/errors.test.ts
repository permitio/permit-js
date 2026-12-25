import { expect, test } from 'vitest';

import { ApproveError, ElementsError } from '#src/errors';

test('an ElementsError has its name, code, message and status', () => {
  const error = new ElementsError('LOGIN_REFUSED', 'No access', { status: 403 });

  expect(error).toBeInstanceOf(Error);
  expect(String(error)).toBe('ElementsError: No access');
  expect({ ...error }).toEqual({ name: 'ElementsError', code: 'LOGIN_REFUSED', status: 403 });
});

test('an ElementsError without a status says so', () => {
  expect(new ElementsError('USER_NOT_FOUND', 'User not found').status).toBeUndefined();
});

test('an ApproveError is an ElementsError with a name of its own and a detail', () => {
  const detail = [{ msg: 'Invite expired' }];
  const error = new ApproveError('APPROVE_REFUSED', 'Invite expired', { status: 422, detail });

  expect(error).toBeInstanceOf(ElementsError);
  expect(String(error)).toBe('ApproveError: Invite expired');
  expect({ ...error }).toEqual({
    name: 'ApproveError',
    code: 'APPROVE_REFUSED',
    status: 422,
    detail,
  });
});

test('an ApproveError without a status or detail says so', () => {
  const error = new ApproveError('TIMEOUT', 'No answer');

  expect(error.status).toBeUndefined();
  expect(error.detail).toBeUndefined();
});
