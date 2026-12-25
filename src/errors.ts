import type { ElementsErrorCode } from '#src/types';

/** Every failure of this SDK. It never holds a token, a header value or a JWT. */
export class ElementsError extends Error {
  /** `'ElementsError'`, or `'ApproveError'` for the subclass. */
  override readonly name: string = 'ElementsError';
  readonly code: ElementsErrorCode;
  /** The HTTP status, when the answer to this SDK's own request is the reason. */
  readonly status: number | undefined;

  constructor(
    code: ElementsErrorCode,
    message: string,
    options: { status?: number | undefined } = {},
  ) {
    super(message);
    this.code = code;
    this.status = options.status;
  }
}

/** `approve()` failed after its options were accepted. */
export class ApproveError extends ElementsError {
  override readonly name = 'ApproveError';
  /** Permit's reason from the answer body, when it gave one. It can hold the email. */
  readonly detail: unknown;

  constructor(
    code: ElementsErrorCode,
    message: string,
    options: { status?: number | undefined; detail?: unknown } = {},
  ) {
    super(code, message, options);
    this.detail = options.detail;
  }
}

/** `text` must not quote the value of an option: it can be a credential. */
export function invalid(text: string): ElementsError {
  return new ElementsError('INVALID_OPTIONS', text);
}
