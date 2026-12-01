// The shared Worker helpers (src/shared-helpers.ts, build 47 clean-up, founder 2026-11-29):
// one copy of what twelve route files each had their own of.
import { describe, expect, it } from "vitest";
import { boundStatement, isPlainObject } from "../src/shared-helpers";

type BindCall = { sql: string; params: unknown[] };

// A D1Database stand-in that only records what was prepared and bound.
function recordingDatabase(calls: BindCall[]): D1Database {
  function prepare(sql: string) {
    function bind(...params: unknown[]) {
      calls.push({ sql, params });
      return { sql, params } as unknown as D1PreparedStatement;
    }
    return { bind } as unknown as D1PreparedStatement;
  }
  return { prepare } as unknown as D1Database;
}

describe("isPlainObject", () => {
  it("is true only for a non-null, non-array object", () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject({ a: 1 })).toBe(true);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject(null)).toBe(false);
    expect(isPlainObject("text")).toBe(false);
    expect(isPlainObject(3)).toBe(false);
    expect(isPlainObject(undefined)).toBe(false);
  });
});

describe("boundStatement", () => {
  it("prepares the SQL and binds every parameter in order", () => {
    const calls: BindCall[] = [];
    const database = recordingDatabase(calls);
    boundStatement(database, "SELECT 1 FROM users WHERE id = ? AND name = ?", "u1", "Ana");
    expect(calls).toEqual([{ sql: "SELECT 1 FROM users WHERE id = ? AND name = ?", params: ["u1", "Ana"] }]);
  });
});
