/** The fields of a value from outside, such as a message or a JSON body. None without an object. */
export function fieldsOf(value: unknown): Readonly<Record<string, unknown>> {
  // Not a copy, as the value can be large.
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

export function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}
