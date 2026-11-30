// takeOption and takeFlag (scripts/environments.mjs), shared by the deploy and copy scripts since
// the build 47 clean-up (founder 2026-11-29): each removes what it takes from the argument list.
import { describe, expect, it } from "vitest";
import { takeFlag, takeOption } from "../scripts/environments.mjs";

describe("takeOption", () => {
  it("returns the value after --name and removes both", () => {
    const args = ["one", "--user", "u1", "--env", "staging"];
    expect(takeOption(args, "user")).toBe("u1");
    expect(args).toEqual(["one", "--env", "staging"]);
  });

  it("is null and leaves the list alone when the option is missing", () => {
    const args = ["one", "--env", "staging"];
    expect(takeOption(args, "user")).toBeNull();
    expect(args).toEqual(["one", "--env", "staging"]);
  });

  it("is an empty string when the option is last", () => {
    const args = ["one", "--out"];
    expect(takeOption(args, "out")).toBe("");
    expect(args).toEqual(["one"]);
  });
});

describe("takeFlag", () => {
  it("is true and removes the flag when present", () => {
    const args = ["--dry-run", "reminders"];
    expect(takeFlag(args, "dry-run")).toBe(true);
    expect(args).toEqual(["reminders"]);
  });

  it("is false and leaves the list alone when absent", () => {
    const args = ["reminders"];
    expect(takeFlag(args, "dry-run")).toBe(false);
    expect(args).toEqual(["reminders"]);
  });
});
