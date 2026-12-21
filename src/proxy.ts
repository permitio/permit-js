import axios, { type AxiosPromise } from 'axios';

import type {
  deleteInterface,
  FoAzInterface,
  getInterface,
  patchInterface,
  postInterface,
  putInterface,
} from '#src/types';

class PermitProxy {
  proxyUrl: string;
  proxyId: string;
  token: string;

  constructor({ proxyId, token }: FoAzInterface) {
    this.proxyId = proxyId;
    this.token = token;
    this.proxyUrl = `https://proxy.api.permit.io/proxy/${proxyId}?url=`;
  }

  get({ url, params, headers }: getInterface): AxiosPromise {
    return axios.get(`${this.proxyUrl}${url}`, { params, headers });
  }

  post({ url, data, headers, params }: postInterface): AxiosPromise {
    return axios.post(`${this.proxyUrl}${url}`, data, { params, headers });
  }

  put({ url, data, headers, params }: putInterface): AxiosPromise {
    return axios.put(`${this.proxyUrl}${url}`, data, { params, headers });
  }

  delete({ url, data, headers, params }: deleteInterface): AxiosPromise {
    return axios.delete(`${this.proxyUrl}${url}`, { params, data, headers });
  }

  patch({ url, data, headers, params }: patchInterface): AxiosPromise {
    return axios.patch(`${this.proxyUrl}${url}`, data, { params, headers });
  }
}

export class Proxy {
  getProxy = (options: FoAzInterface): PermitProxy => new PermitProxy(options);
}
