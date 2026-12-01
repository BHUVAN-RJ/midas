import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrationFileNames } from "./helpers/migrated-d1";

// Migration rename (founder, 2026-11-30, docs/PRODUCT.md section 6 "Open, 2026-11-30"): two
// migrations were numbered 0017 (0017_repair_cancel.sql and 0017_spaces.sql). The sharing one is now
// 0021_spaces.sql. Wrangler tracks applied migrations by file name (d1_migrations), and staging
// already applied 0017_spaces.sql, so docs/DEPLOY.md carries the one-off command that records the
// new name as applied on staging before the next migrate.

const REPO_ROOT = join(__dirname, "..", "..");
const MIGRATIONS_DIRECTORY = join(REPO_ROOT, "backend", "migrations");
const DEPLOY_DOC = readFileSync(join(REPO_ROOT, "docs", "DEPLOY.md"), "utf8");

function numberOf(fileName: string): string {
  return fileName.slice(0, 4);
}

function repeatedNumbers(fileNames: string[]): string[] {
  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const fileName of fileNames) {
    const number = numberOf(fileName);
    if (seen.has(number)) {
      repeated.push(number);
    }
    seen.add(number);
  }
  return repeated;
}

describe("migration numbers", () => {
  it("every migration has its own four-digit number", () => {
    const fileNames = migrationFileNames();
    for (const fileName of fileNames) {
      expect(fileName).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/);
    }
    expect(repeatedNumbers(fileNames)).toEqual([]);
  });

  it("the sharing migration is 0021_spaces.sql, applied after 0020, and 0017_spaces.sql is gone", () => {
    const fileNames = migrationFileNames();
    expect(existsSync(join(MIGRATIONS_DIRECTORY, "0017_spaces.sql"))).toBe(false);
    expect(fileNames).toContain("0021_spaces.sql");
    expect(fileNames.indexOf("0021_spaces.sql")).toBeGreaterThan(fileNames.indexOf("0020_repair_stage.sql"));
    const sharingSql = readFileSync(join(MIGRATIONS_DIRECTORY, "0021_spaces.sql"), "utf8");
    expect(sharingSql).toContain("CREATE TABLE spaces (");
  });

  it("DEPLOY.md records 0021_spaces.sql as applied on staging, as a cd-first command", () => {
    const insertLine =
      `cd ~/Desktop/Midas/midas/backend && npx wrangler d1 execute midas-staging --remote --env staging --command "INSERT INTO d1_migrations (name) VALUES ('0021_spaces.sql')"`;
    expect(DEPLOY_DOC).toContain(insertLine);
    // The step sits in the staging section (3.1), before the live section.
    const stepAt = DEPLOY_DOC.indexOf(insertLine);
    const liveSectionAt = DEPLOY_DOC.indexOf("## 4. Live");
    expect(stepAt).toBeGreaterThan(-1);
    expect(stepAt).toBeLessThan(liveSectionAt);
    // No live command touches d1_migrations: live applies the renamed file normally.
    const liveSection = DEPLOY_DOC.slice(liveSectionAt);
    expect(liveSection).not.toContain("d1_migrations");
  });

  it("no doc or code still names 0017_spaces.sql as the migration to apply", () => {
    const sharingDoc = readFileSync(join(REPO_ROOT, "docs", "SHARING.md"), "utf8");
    expect(sharingDoc).not.toContain("0017_spaces.sql");
    expect(sharingDoc).toContain("0021_spaces.sql");
  });
});
