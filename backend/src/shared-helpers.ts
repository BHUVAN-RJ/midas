// Shared Worker helpers, one copy each (build 47 clean-up, founder 2026-11-29).
// No runtime imports here: some src files that use these (jess.ts, voice.ts, the repair models)
// are also loaded straight into Node by the bench and eval scripts, so this module may only use
// type-only imports and syntax Node can strip.

// Prepares and binds in one named step.
export function boundStatement(db: D1Database, sql: string, ...params: unknown[]): D1PreparedStatement {
  const prepared = db.prepare(sql);
  return prepared.bind(...params);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
