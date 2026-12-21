import permit, {
  ApproveError,
  type LoginInterface,
  LoginMethod,
  type PermitProxy,
} from '@permitio/permit-js';

const options: LoginInterface = { loginMethod: LoginMethod.cookie, loginUrl: '/login' };
const loggedIn: Promise<boolean> = permit.elements.login(options);
const status: number | undefined = new ApproveError().status;
const client: PermitProxy = permit.proxy.getProxy({ proxyId: 'example', token: 'example-token' });
void loggedIn;
void status;
void client;
