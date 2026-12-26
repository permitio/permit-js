import permit, { ApproveError, LoginMethod } from '@permitio/permit-js';
// oxlint-disable-next-line no-duplicate-imports -- TypeScript 4.3 can't read `import { type A }`.
import type { ElementsError, LoginOptions, MountedElement } from '@permitio/permit-js';

const options: LoginOptions = { loginMethod: LoginMethod.cookie, loginUrl: '/login', tenant: 't' };
export const loggedIn: Promise<true> = permit.elements.login(options);
export const mounted: MountedElement = permit.elements.mount(document.body, {
  element: 'user-management',
  envId: '0123456789abcdef0123456789abcdef',
});
export const error: ElementsError = new ApproveError('TIMEOUT', 'No answer');
