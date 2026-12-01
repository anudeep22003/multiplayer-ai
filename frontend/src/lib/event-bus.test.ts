import { describe, expect, it, vi } from "vitest";
import { createEventBus } from "./event-bus";

type TestEvent =
  | { readonly type: "alpha"; readonly value: number }
  | { readonly type: "beta"; readonly label: string };

describe("createEventBus", () => {
  it("delivers events only to subscribers registered for that event type", () => {
    const bus = createEventBus<TestEvent>();
    const onAlpha = vi.fn();
    const onBeta = vi.fn();

    bus.on("alpha", onAlpha);
    bus.on("beta", onBeta);

    bus.emit({ type: "alpha", value: 42 });

    expect(onAlpha).toHaveBeenCalledTimes(1);
    expect(onAlpha).toHaveBeenCalledWith({ type: "alpha", value: 42 });
    expect(onBeta).not.toHaveBeenCalled();
  });

  it("stops delivering events after unsubscribe", () => {
    const bus = createEventBus<TestEvent>();
    const onBeta = vi.fn();

    const unsubscribe = bus.on("beta", onBeta);
    bus.emit({ type: "beta", label: "first" });
    unsubscribe();
    bus.emit({ type: "beta", label: "second" });

    expect(onBeta).toHaveBeenCalledTimes(1);
    expect(onBeta).toHaveBeenCalledWith({ type: "beta", label: "first" });
  });

  it("safely notifies remaining listeners when one unsubscribes during emit", () => {
    const bus = createEventBus<TestEvent>();
    const second = vi.fn();

    let unsubscribeFirst: (() => void) | undefined;
    unsubscribeFirst = bus.on("alpha", () => {
      unsubscribeFirst?.();
    });
    bus.on("alpha", second);

    bus.emit({ type: "alpha", value: 1 });
    bus.emit({ type: "alpha", value: 2 });

    expect(second).toHaveBeenCalledTimes(2);
  });
});
