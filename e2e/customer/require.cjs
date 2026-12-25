const { default: permit, ApproveError, LoginMethod } = require('@permitio/permit-js');

Object.assign(globalThis, { permit, ApproveError, LoginMethod });
