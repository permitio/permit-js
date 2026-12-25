import manifest from '#package.json' with { type: 'json' };
import { ApproveError, PermitElements } from '#src/elements';
import { Proxy } from '#src/proxy';
import { LoginMethod, type Permit } from '#src/types';

// Where an instance holds the version of the package that made it.
const VERSION = Symbol.for('@permitio/permit-js/version');

interface Page {
  _permit?: Permit & { [VERSION]?: string };
}

function createPermit(): Permit {
  const permit: Pick<Permit, 'elements' | 'proxy'> = {
    elements: new PermitElements(),
    proxy: new Proxy(),
  };
  // Up to 0.7.0 the package was CommonJS only, so in an ES module project the default import
  // could be the whole module, and apps wrote `permit.default.elements` and `permit.LoginMethod`.
  // That spelling still works. Not enumerable, so that a copy or a serialized permit does not
  // hold them. Getters, because state libraries wrap or deeply copy plain values: Vue can't wrap
  // a read-only one, and MobX would follow `default` without end.
  return Object.defineProperties(permit, {
    default: { get: () => permit },
    LoginMethod: { get: () => LoginMethod },
    ApproveError: { get: () => ApproveError },
    [VERSION]: { value: manifest.version },
  }) as Permit;
}

// Share login state across bundles in the same page that have the same version. An instance of
// another version runs that version's code, so this copy makes its own.
function sharedPermit(page: Page): Permit {
  if (page._permit?.[VERSION] === manifest.version) {
    return page._permit;
  }
  return (page._permit = createPermit());
}

// SSR has no browser session.
const page = globalThis.window as Page | undefined;
export const permit: Permit = page === undefined ? createPermit() : sharedPermit(page);
