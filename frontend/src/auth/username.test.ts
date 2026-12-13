import { describe, expect, it } from "vitest";
import { deriveSuggestedUsername, validateUsername } from "./username";

describe("validateUsername", () => {
  it("trims and lowercases a single-word username", () => {
    expect(validateUsername("  AlIcE  ")).toEqual({
      ok: true,
      username: "alice",
    });
  });

  it("rejects empty or whitespace-only usernames", () => {
    expect(validateUsername("")).toEqual({
      ok: false,
      error: "Please enter a username.",
    });
    expect(validateUsername("   \t\n ")).toEqual({
      ok: false,
      error: "Please enter a username.",
    });
  });

  it("rejects usernames containing internal whitespace", () => {
    expect(validateUsername("alice smith")).toEqual({
      ok: false,
      error: "Username cannot contain spaces.",
    });
    expect(validateUsername("alice\tsmith")).toEqual({
      ok: false,
      error: "Username cannot contain spaces.",
    });
  });
});

describe("deriveSuggestedUsername", () => {
  it("prefers givenName and normalizes it to a lowercase single word", () => {
    expect(
      deriveSuggestedUsername({
        givenName: "  Ada Mary  ",
        fullName: "Grace Hopper",
        name: "Alan Turing",
        email: "fallback@example.com",
      }),
    ).toBe("ada");
  });

  it("falls back to first token of fullName, then name, then email local part", () => {
    expect(
      deriveSuggestedUsername({
        fullName: "  Grace Hopper ",
        email: "gh@example.com",
      }),
    ).toBe("grace");

    expect(
      deriveSuggestedUsername({
        name: "  Alan Turing ",
        email: "at@example.com",
      }),
    ).toBe("alan");

    expect(
      deriveSuggestedUsername({
        email: "  Ada.Lovelace@Example.com ",
      }),
    ).toBe("ada.lovelace");
  });

  it("returns empty string when metadata has no usable candidate", () => {
    expect(deriveSuggestedUsername({})).toBe("");
    expect(
      deriveSuggestedUsername({
        givenName: 123,
        fullName: "   ",
        email: "@missinglocal.com",
      }),
    ).toBe("");
  });
});
