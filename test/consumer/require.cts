import sdk = require('@permitio/permit-js');

const logout: Promise<boolean> = sdk.default.elements.logout();
const cookie: sdk.LoginMethod = sdk.LoginMethod.cookie;
void logout;
void cookie;
