import { PermitElements } from '#src/elements';
import { Proxy } from '#src/proxy';
import type { Permit } from '#src/types';

function createPermit(): Permit {
  return { elements: new PermitElements(), proxy: new Proxy() };
}

// Share login state across bundles in the same page. SSR has no browser session.
const page = globalThis.window as (Window & { _permit?: Permit }) | undefined;
export const permit: Permit =
  page === undefined ? createPermit() : (page._permit ??= createPermit());
