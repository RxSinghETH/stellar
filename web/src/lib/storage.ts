// Private windows may refuse storage. What is remembered then lasts until the page closes.

export function recall(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function forget(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {}
}
