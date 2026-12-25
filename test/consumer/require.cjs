const {
  default: permit,
  ApproveError,
  ElementsError,
  LoginMethod,
} = require('@permitio/permit-js');

globalThis.app = { permit, ApproveError, ElementsError, LoginMethod };
