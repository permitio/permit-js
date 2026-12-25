/** How long a request may take, the body of its answer included. */
export const REQUEST_MS = 10_000;

const JSON_TYPE = 'application/json';

/** A request, or the body of its answer, took longer than REQUEST_MS. */
export class RequestTimeoutError extends Error {
  constructor() {
    super(`The request took longer than ${REQUEST_MS / 1000} seconds`);
    this.name = 'RequestTimeoutError';
  }
}

async function send(
  url: string,
  headers: HeadersInit,
  json: unknown,
  signal: AbortSignal,
): Promise<Response> {
  try {
    const sent = new Headers();
    const given: Iterable<[string, string | undefined]> =
      Symbol.iterator in headers ? headers : Object.entries(headers);
    for (const [name, value] of given) {
      // Headers would send undefined as the text 'undefined'.
      if (value !== undefined) sent.append(name, value);
    }
    if (!sent.get('Accept')) sent.set('Accept', JSON_TYPE);
    if (!sent.has('Content-Type')) sent.set('Content-Type', JSON_TYPE);
    const request = new Request(url, {
      method: 'POST',
      credentials: 'include',
      headers: sent,
      body: JSON.stringify(json),
      signal,
    });
    // The signal goes to fetch as well: Node stops following the Request's own once the Request
    // is garbage collected.
    return await fetch(request, { signal });
  } catch {
    // The runtime's error can name a header's value, which can be a credential.
    throw new Error('The request could not be sent or got no answer');
  }
}

/**
 * POSTs `json` once, with cookies, and returns what `read` makes of the answer, whatever its
 * status. Nothing is sent again and nothing is logged. A value in `headers` replaces the
 * default of that name.
 *
 * Rejects with a RequestTimeoutError after REQUEST_MS, and then aborts the request. `read` gets
 * the request's AbortController, to give up on a body earlier.
 */
export async function postJson<T>(
  url: string,
  headers: HeadersInit,
  json: unknown,
  read: (response: Response, abort: AbortController) => Promise<T>,
): Promise<T> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new RequestTimeoutError());
    }, REQUEST_MS);
  });
  const answer = send(url, headers, json, abort.signal).then((response) => read(response, abort));
  try {
    // Raced, because a page's fetch wrapper may ignore the signal.
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}
