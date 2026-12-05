import { describe, expect, it } from "vitest";
import { validateLoginUsername } from "./useLogin";

describe("validateLoginUsername", () => {
  it("trims valid single-word usernames", () => {
    expect(validateLoginUsername("  alice  ")).toEqual({
      ok: true,
      username: "alice",
    });
  });

  it("rejects empty or whitespace-only usernames", () => {
    expect(validateLoginUsername("   ")).toEqual({
      ok: false,
      error: "Enter a username.",
    });
  });

  it("rejects usernames containing internal whitespace", () => {
    expect(validateLoginUsername("alice smith")).toEqual({
      ok: false,
      error: "Username cannot contain spaces.",
    });
    expect(validateLoginUsername("alice\tsmith")).toEqual({
      ok: false,
      error: "Username cannot contain spaces.",
    });
  });
});
