import axios from 'axios';
import { afterEach, expect, test } from 'vitest';

import permit from '#src/index';

const originalAdapter = axios.defaults.adapter;
afterEach(() => {
  if (originalAdapter === undefined) delete axios.defaults.adapter;
  else axios.defaults.adapter = originalAdapter;
});

test.each(['get', 'post', 'put', 'patch', 'delete'] as const)(
  'the %s proxy forwards the request and returns the Axios response',
  async (method) => {
    axios.defaults.adapter = async (config) => ({
      data: { ok: true },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
    const proxy = permit.proxy.getProxy({ proxyId: 'proxy', token: 'example-token' });
    const url = 'https://service.example.com/users';
    const params = { offset: 10 };
    const data = { user: 'example' };
    const headers = { 'X-Request': 'test' };
    const response = await proxy[method]({ url, params, headers, data });
    expect(response.data).toEqual({ ok: true });
    expect(response.config.method).toBe(method);
    expect(response.config.url).toBe(`https://proxy.api.permit.io/proxy/proxy?url=${url}`);
    expect(response.config.params).toEqual(params);
    expect(response.config.headers.get('X-Request')).toBe('test');
    expect(response.config.data).toBe(method === 'get' ? undefined : JSON.stringify(data));
  },
);
