import type { FoAzInterface, PermitProxy, Proxy as ProxyInterface } from '#src/types';
import { warnOnce } from '#src/warn-once';

const removed = (): Promise<never> =>
  Promise.reject(new Error('permit.proxy was removed: its service no longer exists.'));

export class Proxy implements ProxyInterface {
  getProxy = (_options: FoAzInterface): PermitProxy => {
    warnOnce(
      'permit.proxy is deprecated and will be removed in 1.0: its service no longer exists.',
    );
    return { get: removed, post: removed, put: removed, delete: removed, patch: removed };
  };
}
