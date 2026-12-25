import manifest from '#package.json' with { type: 'json' };
import { approve } from '#src/approve';
import { elementUrl } from '#src/element-url';
import { login } from '#src/login';
import { endSession, logout } from '#src/logout';
import { mount } from '#src/mount';
import { createPageState } from '#src/session';
import type { PermitJs } from '#src/types';

function createPermit(): PermitJs {
  const page = createPageState(endSession);
  return {
    elements: {
      get isConnected() {
        return page.session() !== undefined;
      },
      login: (options) => login(page, options),
      logout: (options) => logout(page, options),
      mount: (container, options) => mount(page, container, options),
      elementUrl: (options) => elementUrl(page, options),
      approve: (options) => approve(page, options),
    },
  };
}

// Copies of one version share their state: the two module formats in one bundle, or two bundles.
// Another version could have another shape, so the exact version is part of the name.
const NAME = Symbol.for(`@permitio/permit-js@${manifest.version}`);
// The compiler doesn't know this name. Only the last line writes to it.
const shared = globalThis as Readonly<Record<symbol, PermitJs | undefined>>;

export const permit: PermitJs = shared[NAME] ?? createPermit();
// Gives false, where an assignment throws, when a server or worker has fixed its globals.
Reflect.set(shared, NAME, permit);
