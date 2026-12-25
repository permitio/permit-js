/* oxlint-disable import/no-named-as-default-member -- The bridge puts these names on permit. */
import permit, {
  ApproveError,
  type LoginInterface,
  LoginMethod,
  type PermitProxy,
} from '@permitio/permit-js';

const options: LoginInterface = { loginMethod: LoginMethod.cookie, loginUrl: '/login' };
const loggedIn: Promise<boolean> = permit.elements.login(options);
const status: number | undefined = new ApproveError().status;
const respelled: Promise<boolean> = permit.default.elements.login({
  loginMethod: permit.LoginMethod.cookie,
  loginUrl: '/login',
});
const respelledStatus: number | undefined = new permit.ApproveError().status;
const client: PermitProxy = permit.proxy.getProxy({ proxyId: 'example', token: 'example-token' });
void loggedIn;
void status;
void respelled;
void respelledStatus;
void client;
