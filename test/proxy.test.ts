import { afterEach, expect, test, vi } from 'vitest';

import permit from '#src/index';

afterEach(() => {
  vi.restoreAllMocks();
});

test.each(['get', 'post', 'put', 'patch', 'delete'] as const)(
  'the %s proxy rejects without a request',
  async (method) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
    const proxy = permit.proxy.getProxy({ proxyId: 'proxy', token: 'example-token' });

    await expect(proxy[method]({ url: 'https://service.example.com/users' })).rejects.toThrow(
      'permit.proxy was removed: its service no longer exists.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
