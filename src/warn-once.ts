const written = new Set<string>();

/** Writes `text` to the console as a warning, only the first time this page asks for it. */
export function warnOnce(text: string): void {
  if (written.has(text)) {
    return;
  }
  written.add(text);
  console.warn(`[@permitio/permit-js] ${text}`);
}
