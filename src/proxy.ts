import type { FoAzInterface, PermitProxy, Proxy as ProxyInterface } from '#src/types';

const removed = (): Promise<never> =>
  Promise.reject(new Error('permit.proxy was removed: its service no longer exists.'));

export class Proxy implements ProxyInterface {
  getProxy = (_options: FoAzInterface): PermitProxy => ({
    get: removed,
    post: removed,
    put: removed,
    delete: removed,
    patch: removed,
  });
}
