import { beforeEach, describe, expect, it } from "vitest";
import {
  consumeReturnTo,
  type KeyValueStorage,
  saveReturnTo,
} from "./returnTo";

function createMemoryStorage(): KeyValueStorage {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

describe("returnTo deep-link storage", () => {
  let storage: KeyValueStorage;

  beforeEach(() => {
    storage = createMemoryStorage();
  });

  it("saves and consumes a safe relative path once", () => {
    saveReturnTo("/?jt=invite-123", storage);

    expect(consumeReturnTo(storage)).toBe("/?jt=invite-123");
    expect(consumeReturnTo(storage)).toBeNull();
  });

  it("preserves thread routes with query params", () => {
    saveReturnTo("/t/thread-42?tab=chat", storage);

    expect(consumeReturnTo(storage)).toBe("/t/thread-42?tab=chat");
  });

  it("ignores bare root path and rejects external or protocol-relative URLs", () => {
    saveReturnTo("/", storage);
    expect(consumeReturnTo(storage)).toBeNull();

    saveReturnTo("https://evil.example.com/phish", storage);
    expect(consumeReturnTo(storage)).toBeNull();

    saveReturnTo("//evil.example.com/phish", storage);
    expect(consumeReturnTo(storage)).toBeNull();
  });

  it("clears tampered unsafe values found in storage", () => {
    storage.setItem("multiplayer-ai:auth:returnTo", "//evil.example.com");

    expect(consumeReturnTo(storage)).toBeNull();
    expect(storage.getItem("multiplayer-ai:auth:returnTo")).toBeNull();
  });
});
