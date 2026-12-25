/* oxlint-disable import/no-named-as-default-member -- The bridge puts these names on permit. */
import permit, {
  ApproveError,
  type ApproveOptions,
  type LoginInterface,
  LoginMethod,
  type LoginOptions,
  type PermitProxy,
} from '@permitio/permit-js';

const options: LoginInterface = { loginMethod: LoginMethod.cookie, loginUrl: '/login' };
const loggedIn: Promise<boolean> = permit.elements.login(options);
const sameOptions: LoginOptions = options;
const invite: ApproveOptions = {
  inviteCode: 'code',
  email: 'a@example.com',
  token: 't',
  envId: 'id',
};
const logoutUrl: string | undefined = options.loginUrl;
const loggedOut: Promise<boolean> = permit.elements.logout();
const loggedOutThere: Promise<boolean> = permit.elements.logout(logoutUrl);
const status: number | undefined = new ApproveError().status;
const respelled: Promise<boolean> = permit.default.elements.login({
  loginMethod: permit.LoginMethod.cookie,
  loginUrl: '/login',
});
const respelledStatus: number | undefined = new permit.ApproveError().status;
const client: PermitProxy = permit.proxy.getProxy({ proxyId: 'example', token: 'example-token' });
void loggedIn;
void sameOptions;
void invite;
void loggedOut;
void loggedOutThere;
void status;
void respelled;
void respelledStatus;
void client;
