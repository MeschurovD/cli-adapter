/** Shared tolerant helpers for parsing CLI JSON events (used by adapters). */

export function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
}

/** Pull a non-empty string field, trying several candidate keys. */
export function pick(obj: unknown, ...keys: string[]): string | undefined {
  const rec = asRecord(obj);
  if (!rec) return undefined;
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === 'string' && v.length > 0) return v;
  }
  return undefined;
}

/** Pull a numeric field, returning undefined for anything non-numeric. */
export function num(obj: unknown, key: string): number | undefined {
  const v = asRecord(obj)?.[key];
  return typeof v === 'number' ? v : undefined;
}

/** Parse a JSON line into a record, or undefined if it isn't a JSON object. */
export function parseJsonObject(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return undefined;
  try {
    return asRecord(JSON.parse(trimmed));
  } catch {
    return undefined;
  }
}
