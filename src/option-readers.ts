import { envIdHex, readDeployment } from '#src/deployment';
import { invalid } from '#src/errors';

/** The options of a call by name, as the caller gave them. */
export type Given = Readonly<Record<string, unknown>>;

// Each reader below gives the value of one option, and throws when it is missing or malformed.

/** What `read` gives, or undefined for an option that is left out. */
export function optional<T>(
  given: Given,
  name: string,
  read: (given: Given, name: string) => T,
): T | undefined {
  return given[name] === undefined ? undefined : read(given, name);
}

export function readText(given: Given, name: string): string {
  const value = given[name];
  // encodeURIComponent() throws for half of a surrogate pair.
  if (typeof value !== 'string' || value === '' || /\p{Surrogate}/u.test(value)) {
    throw invalid(`${name} must be a string that is not empty.`);
  }
  return value;
}

export function readBoolean(given: Given, name: string): boolean {
  const value = given[name];
  if (typeof value !== 'boolean') throw invalid(`${name} must be true or false.`);
  return value;
}

export function readEnvId(given: Given): string {
  const envId = envIdHex(given['envId']);
  if (envId === undefined) {
    throw invalid(
      "envId must be the environment's id, not its key. The id is the envId value in the iframe " +
        "address that the dashboard's Generate Code dialog shows.",
    );
  }
  return envId;
}

export function readAddress(given: Given, name: string): string {
  const address = readText(given, name);
  // Called for its errors.
  readDeployment({ [name]: address });
  return address;
}

/** Throws when the browser can't send `headers`, which come from the option `name`. */
function requireSendable(name: string, headers: Record<string, string>): void {
  try {
    // oxlint-disable-next-line no-new -- The constructor does the check.
    new Headers(headers);
  } catch {
    throw invalid(`${name} has a character that an HTTP header can't hold.`);
  }
}

export function readToken(given: Given): string {
  const token = readText(given, 'token');
  requireSendable('token', { Authorization: `Bearer ${token}` });
  return token;
}

/** The entries that have a value, or undefined unless that is one string for each header name. */
function textsByName(headers: unknown): Record<string, string> | undefined {
  // A list or a Map has no header names as its keys.
  if (typeof headers !== 'object' || headers === null || Symbol.iterator in headers) {
    return undefined;
  }
  const entries = Object.entries(headers).filter(([, value]) => value !== undefined);
  const names = new Set(entries.map(([name]) => name.toLowerCase()));
  const areTexts = entries.every(([, value]) => typeof value === 'string');
  return areTexts && names.size === entries.length ? Object.fromEntries(entries) : undefined;
}

export function readHeaders({ headers }: Given): Record<string, string> {
  const texts = textsByName(headers instanceof Headers ? Object.fromEntries(headers) : headers);
  if (texts === undefined) {
    throw invalid('headers must be an object with one string for each header name.');
  }
  requireSendable('headers', texts);
  return texts;
}
