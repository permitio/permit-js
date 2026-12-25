/* oxlint-disable import/no-named-as-default-member -- The bridge puts these names on permit. */
import { expect, test, vi } from 'vitest';
import permit, { ApproveError, LoginMethod } from '#src/index';
import { ApproveError as ElementsApproveError, PermitElements } from '#src/elements';

test('Permit exists', () => {
  expect(permit).toBeInstanceOf(Object);
});

test('Permit has elements', () => {
  expect(permit.elements).toBeInstanceOf(Object);
});

test('Permit elements has login', () => {
  expect(permit.elements.login).toBeInstanceOf(Function);
});

test('Permit elements has logout', () => {
  expect(permit.elements.logout).toBeInstanceOf(Function);
});

test('help() names the address of the Elements documentation', () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const text = new PermitElements().help();
  expect(text).toContain('https://docs.permit.io/embeddable-uis/overview/');
  expect(info).toHaveBeenCalledWith(text);
  info.mockRestore();
});

test('The entry point exports ApproveError', () => {
  expect(ApproveError).toBe(ElementsApproveError);
});

test('The default export also answers to the spelling that 0.7.0 needed in ES modules', () => {
  expect(permit.default).toBe(permit);
  expect(permit.LoginMethod).toBe(LoginMethod);
  expect(permit.ApproveError).toBe(ApproveError);
  expect(Object.keys(permit)).toEqual(['elements', 'proxy']);
  expect(() => JSON.stringify(permit)).not.toThrow();
});

// Vue wraps every object that it hands out in a proxy.
function wrap<T extends object>(target: T): T {
  return new Proxy(target, {
    get: (source, name) => {
      const value: unknown = Reflect.get(source, name);
      return typeof value === 'object' && value !== null ? wrap(value) : value;
    },
  });
}

test('State libraries can hold permit, in both spellings', () => {
  expect(wrap(permit).default.elements.login).toBe(permit.elements.login);
  expect(wrap(permit).LoginMethod.cookie).toBe(LoginMethod.cookie);
  // MobX copies the value of every own property, deeply.
  const properties = Object.values(Object.getOwnPropertyDescriptors(permit));
  expect(properties.map(({ value }) => value as unknown)).not.toContain(permit);
});
