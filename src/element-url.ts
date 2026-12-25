import { readDeployment } from '#src/deployment';
import { checkElement } from '#src/options';
import type { PageState } from '#src/session';
import type { ElementOptions } from '#src/types';

/** `element` holds checked options. */
export function elementAddress(page: PageState, element: ElementOptions): URL {
  const { embedUrl } = readDeployment({
    embedUrl: element.embedUrl ?? page.deployment().embedUrl,
  });
  const address = new URL(`${embedUrl}/${element.element}`);
  address.searchParams.set('envId', element.envId);
  if (element.darkMode) address.searchParams.set('darkMode', 'true');
  for (const name of ['tenantKey', 'resourceKey', 'resourceInstanceKey'] as const) {
    const key = element[name];
    if (key !== undefined) address.searchParams.set(name, key);
  }
  return address;
}

/** Never with `elementsToken`: only mount() can hand the token to the element. */
export function elementUrl(page: PageState, options: ElementOptions): string {
  return elementAddress(page, checkElement(options)).href;
}
