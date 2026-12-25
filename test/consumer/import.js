import permit, { ApproveError, ElementsError, LoginMethod } from '@permitio/permit-js';

globalThis.app = { permit, ApproveError, ElementsError, LoginMethod };
