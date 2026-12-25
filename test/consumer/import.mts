import permit, {
  type ApprovedUser,
  ApproveError,
  ElementsError,
  type ElementsErrorCode,
  LoginMethod,
  type LoginOptions,
  type MountedElement,
} from '@permitio/permit-js';

const options: LoginOptions = { loginMethod: LoginMethod.bearer, loginUrl: '/login', token: 't' };
const method: LoginMethod = 'cookie';
const envId = '0123456789abcdef0123456789abcdef';
export const loggedIn: Promise<true> = permit.elements.login(options);
export const sameMethod: typeof LoginMethod.cookie = method;
export const mounted: MountedElement = permit.elements.mount(document.body, {
  element: 'user-management',
  envId,
});
export const approved: Promise<ApprovedUser> = permit.elements.approve({
  inviteCode: 'code',
  email: 'a@example.com',
  token: 't',
  envId,
});
export const code: ElementsErrorCode = new ElementsError('TIMEOUT', 'No answer').code;
export const status: number | undefined = new ApproveError('TIMEOUT', 'No answer').status;
