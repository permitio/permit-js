import sdk = require('@permitio/permit-js');

export const loggedOut: Promise<boolean> = sdk.default.elements.logout();
export const method: sdk.LoginMethod = sdk.LoginMethod.cookie;
export const code: sdk.ElementsErrorCode = new sdk.ElementsError('TIMEOUT', 'No answer').code;
