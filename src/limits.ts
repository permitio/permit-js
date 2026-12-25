/** Each request of the SDK, the body of its answer included. */
export const REQUEST_MS = 10_000;

/** The body of an error answer. The call has failed by then, and waits only for the reason. */
export const ERROR_BODY_MS = 2000;

/** The login frame in total: every redirect and Permit's login page. */
export const LOGIN_FRAME_MS = 10_000;

/** After the login frame loaded without an answer. */
export const LOGIN_AFTER_LOAD_MS = 3000;

/** The logout frame in total. */
export const LOGOUT_MS = 10_000;

/** After the logout frame loaded without the message. */
export const LOGOUT_AFTER_LOAD_MS = 1000;

/** Between two posts of the token to a mounted element. */
export const TOKEN_SEND_EVERY_MS = 400;

/** After each `load` of a mounted element. The element itself waits as long for its token. */
export const TOKEN_SEND_FOR_MS = 30_000;
