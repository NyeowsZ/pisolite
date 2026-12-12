/**
 * Cross-driver PostgreSQL unique-constraint violation (23505) detector.
 * Walks `.cause` up to depth 4 to handle Drizzle ORM, PGlite (`constraint`),
 * and postgres.js (`constraint_name`) error wrappers identically.
 */
export function isUniqueViolation(
  err: unknown,
  constraintName?: string,
): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const rec = current as Record<string, unknown>;
    if (rec.code === "23505") {
      if (!constraintName) return true;
      const actual =
        (typeof rec.constraint === "string" ? rec.constraint : undefined) ??
        (typeof rec.constraint_name === "string" ? rec.constraint_name : undefined) ??
        (typeof rec.message === "string" ? rec.message : "");
      return actual.includes(constraintName);
    }
    current = rec.cause;
  }
  return false;
}
