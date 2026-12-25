import { afterEach, beforeEach, vi } from 'vitest';

import { PAGE_URL } from '#test/support/page';

export interface SentRequest {
  url: string;
  method: string;
  credentials: string;
  redirect: string;
  headers: Record<string, string>;
  body: string;
}

type Respond = (request: SentRequest) => Response | Promise<Response>;

const requests: SentRequest[] = [];
let respond: Respond;

/** Every request since the start of the test, in order. */
export function sentRequests(): readonly SentRequest[] {
  return requests;
}

/** Answers every later request. Until then a request fails as it does without a network. */
export function answerRequests(answer: Respond): void {
  respond = answer;
}

async function fakeFetch(address: string, init: RequestInit): Promise<Response> {
  // In a page, a request's address is relative to the page's.
  const request = new Request(new URL(address, PAGE_URL), init);
  const { url, method, credentials, redirect } = request;
  const headers = Object.fromEntries(request.headers);
  const sent = { url, method, credentials, redirect, headers, body: '' };
  requests.push(sent);
  sent.body = await request.text();
  return respond(sent);
}

/** Gives each test of the file a network that it answers for. */
export function useNetwork(): void {
  beforeEach(() => {
    requests.length = 0;
    respond = () => {
      throw new TypeError('Failed to fetch');
    };
    vi.stubGlobal('fetch', fakeFetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
}
