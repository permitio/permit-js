const {
  default: permit,
  ApproveError,
  ElementsError,
  LoginMethod,
} = require('@permitio/permit-js');

Object.assign(globalThis, { permit, ApproveError, ElementsError, LoginMethod });
