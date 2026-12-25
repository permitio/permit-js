import { ApproveError, PermitElements } from '#src/elements';
import { Proxy } from '#src/proxy';
import { LoginMethod, type Permit } from '#src/types';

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
  }) as Permit;
}

// Share login state across bundles in the same page. SSR has no browser session.
const page = globalThis.window as (Window & { _permit?: Permit }) | undefined;
export const permit: Permit =
  page === undefined ? createPermit() : (page._permit ??= createPermit());
