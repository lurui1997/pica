/**
 * Parse an optional USD budget from a request body.
 * Missing or blank values use the fallback. An explicit 0 is kept: the gateway only
 * enforces a token budget when it is greater than 0, so 0 means unlimited and must
 * not silently become the default limit.
 * Negative, non-finite, or non-numeric values are rejected (returns null).
 */
export function parseOptionalBudget(value: unknown, fallback: number): number | null {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string' && value.trim() === '') return fallback;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}
