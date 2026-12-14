/**
 * Presentation layer — ambient CSS + SVG starfield background for the login screen.
 *
 * Uses two seamlessly tiled `2x2` layers drifting diagonally up-right at prime-ish
 * speeds (`34s` and `52s`) so the combined field feels organic and never visibly
 * resets. Individual 4-point stars periodically perform a playful quick blink.
 *
 * Tune visual intensity via `LAYER_OPACITY_CLASSES` below.
 */

import type { CSSProperties } from "react";

/** Adjust these two opacity tokens to make the starfield subtler or bolder. */
const LAYER_OPACITY_CLASSES = {
  far: "text-foreground/20 dark:text-foreground/25",
  near: "text-foreground/32 dark:text-foreground/38",
} as const;

interface StarSpec {
  readonly id: string;
  /** X position as percentage (`0`–`100`) within the tile. */
  readonly x: number;
  /** Y position as percentage (`0`–`100`) within the tile. */
  readonly y: number;
  /** Star bounding size in pixels. */
  readonly size: number;
  /** Initial rotation in degrees for organic variety. */
  readonly rotate: number;
  /** Blink cycle duration in seconds (`null` for calm non-blinking stars). */
  readonly blinkDurationSec: number | null;
  /** Staggered negative delay in seconds so stars blink independently from frame 0. */
  readonly blinkDelaySec: number;
}

const FAR_STARS: ReadonlyArray<StarSpec> = [
  {
    id: "f1",
    x: 7,
    y: 12,
    size: 10,
    rotate: 0,
    blinkDurationSec: 7.4,
    blinkDelaySec: -1.2,
  },
  {
    id: "f2",
    x: 21,
    y: 28,
    size: 9,
    rotate: 12,
    blinkDurationSec: null,
    blinkDelaySec: 0,
  },
  {
    id: "f3",
    x: 36,
    y: 9,
    size: 11,
    rotate: -8,
    blinkDurationSec: 6.2,
    blinkDelaySec: -4.1,
  },
  {
    id: "f4",
    x: 52,
    y: 22,
    size: 8,
    rotate: 6,
    blinkDurationSec: 8.6,
    blinkDelaySec: -2.8,
  },
  {
    id: "f5",
    x: 68,
    y: 14,
    size: 11,
    rotate: -10,
    blinkDurationSec: null,
    blinkDelaySec: 0,
  },
  {
    id: "f6",
    x: 85,
    y: 19,
    size: 10,
    rotate: 15,
    blinkDurationSec: 6.8,
    blinkDelaySec: -5.3,
  },
  {
    id: "f7",
    x: 14,
    y: 48,
    size: 9,
    rotate: -6,
    blinkDurationSec: 7.9,
    blinkDelaySec: -3.4,
  },
  {
    id: "f8",
    x: 31,
    y: 56,
    size: 11,
    rotate: 8,
    blinkDurationSec: null,
    blinkDelaySec: 0,
  },
  {
    id: "f9",
    x: 47,
    y: 44,
    size: 9,
    rotate: -14,
    blinkDurationSec: 5.8,
    blinkDelaySec: -0.9,
  },
  {
    id: "f10",
    x: 63,
    y: 53,
    size: 10,
    rotate: 4,
    blinkDurationSec: 7.1,
    blinkDelaySec: -6.0,
  },
  {
    id: "f11",
    x: 79,
    y: 46,
    size: 8,
    rotate: 11,
    blinkDurationSec: null,
    blinkDelaySec: 0,
  },
  {
    id: "f12",
    x: 93,
    y: 58,
    size: 11,
    rotate: -9,
    blinkDurationSec: 6.5,
    blinkDelaySec: -2.1,
  },
  {
    id: "f13",
    x: 9,
    y: 81,
    size: 10,
    rotate: 5,
    blinkDurationSec: 8.1,
    blinkDelaySec: -4.7,
  },
  {
    id: "f14",
    x: 26,
    y: 74,
    size: 8,
    rotate: -12,
    blinkDurationSec: null,
    blinkDelaySec: 0,
  },
  {
    id: "f15",
    x: 43,
    y: 88,
    size: 11,
    rotate: 9,
    blinkDurationSec: 6.3,
    blinkDelaySec: -1.6,
  },
  {
    id: "f16",
    x: 60,
    y: 79,
    size: 9,
    rotate: -4,
    blinkDurationSec: 7.6,
    blinkDelaySec: -5.1,
  },
  {
    id: "f17",
    x: 76,
    y: 90,
    size: 10,
    rotate: 14,
    blinkDurationSec: null,
    blinkDelaySec: 0,
  },
  {
    id: "f18",
    x: 91,
    y: 83,
    size: 9,
    rotate: -7,
    blinkDurationSec: 5.9,
    blinkDelaySec: -3.2,
  },
];

const NEAR_STARS: ReadonlyArray<StarSpec> = [
  {
    id: "n1",
    x: 12,
    y: 20,
    size: 16,
    rotate: 6,
    blinkDurationSec: 5.4,
    blinkDelaySec: -0.8,
  },
  {
    id: "n2",
    x: 29,
    y: 38,
    size: 14,
    rotate: -10,
    blinkDurationSec: 6.7,
    blinkDelaySec: -3.9,
  },
  {
    id: "n3",
    x: 46,
    y: 15,
    size: 17,
    rotate: 8,
    blinkDurationSec: 4.9,
    blinkDelaySec: -2.2,
  },
  {
    id: "n4",
    x: 64,
    y: 31,
    size: 15,
    rotate: -6,
    blinkDurationSec: null,
    blinkDelaySec: 0,
  },
  {
    id: "n5",
    x: 82,
    y: 11,
    size: 16,
    rotate: 12,
    blinkDurationSec: 5.8,
    blinkDelaySec: -4.4,
  },
  {
    id: "n6",
    x: 19,
    y: 66,
    size: 15,
    rotate: -8,
    blinkDurationSec: 6.1,
    blinkDelaySec: -1.7,
  },
  {
    id: "n7",
    x: 39,
    y: 72,
    size: 18,
    rotate: 5,
    blinkDurationSec: 5.2,
    blinkDelaySec: -3.1,
  },
  {
    id: "n8",
    x: 57,
    y: 61,
    size: 14,
    rotate: -12,
    blinkDurationSec: 7.0,
    blinkDelaySec: -5.5,
  },
  {
    id: "n9",
    x: 74,
    y: 70,
    size: 16,
    rotate: 9,
    blinkDurationSec: 5.6,
    blinkDelaySec: -2.6,
  },
  {
    id: "n10",
    x: 90,
    y: 39,
    size: 15,
    rotate: -5,
    blinkDurationSec: 6.4,
    blinkDelaySec: -0.5,
  },
  {
    id: "n11",
    x: 8,
    y: 92,
    size: 14,
    rotate: 11,
    blinkDurationSec: null,
    blinkDelaySec: 0,
  },
  {
    id: "n12",
    x: 86,
    y: 88,
    size: 17,
    rotate: -9,
    blinkDurationSec: 5.1,
    blinkDelaySec: -4.0,
  },
];

const TILE_QUADRANTS = ["tl", "tr", "bl", "br"] as const;

interface StarTileProps {
  readonly stars: ReadonlyArray<StarSpec>;
  readonly tileKey: string;
}

function StarTile({ stars, tileKey }: StarTileProps) {
  return (
    <div className="relative h-full w-full">
      {stars.map((star) => {
        const blinkStyle =
          star.blinkDurationSec !== null
            ? ({
                "--blink-duration": `${star.blinkDurationSec}s`,
                "--blink-delay": `${star.blinkDelaySec}s`,
              } as CSSProperties)
            : undefined;

        return (
          <span
            key={`${tileKey}-${star.id}`}
            style={{
              left: `${star.x}%`,
              top: `${star.y}%`,
              width: star.size,
              height: star.size,
              transform: `rotate(${star.rotate}deg)`,
            }}
            className="absolute block"
          >
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className="h-full w-full overflow-visible"
            >
              <path
                d="M12 1.5C12.9 7.8 16.2 11.1 22.5 12C16.2 12.9 12.9 16.2 12 22.5C11.1 16.2 7.8 12.9 1.5 12C7.8 11.1 11.1 7.8 12 1.5Z"
                style={blinkStyle}
                className={
                  star.blinkDurationSec !== null
                    ? "animate-starfield-blink"
                    : undefined
                }
              />
            </svg>
          </span>
        );
      })}
    </div>
  );
}

interface StarLayerProps {
  readonly stars: ReadonlyArray<StarSpec>;
  readonly driftDurationSec: number;
  readonly opacityClass: string;
  readonly layerId: string;
}

function StarLayer({
  stars,
  driftDurationSec,
  opacityClass,
  layerId,
}: StarLayerProps) {
  const driftStyle = {
    "--drift-duration": `${driftDurationSec}s`,
  } as CSSProperties;

  return (
    <div
      style={driftStyle}
      className={`animate-starfield-drift absolute top-0 left-0 grid h-[200%] w-[200%] grid-cols-2 grid-rows-2 ${opacityClass}`}
    >
      {TILE_QUADRANTS.map((quadrant) => (
        <StarTile
          key={`${layerId}-${quadrant}`}
          tileKey={`${layerId}-${quadrant}`}
          stars={stars}
        />
      ))}
    </div>
  );
}

export function StarfieldBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
    >
      <StarLayer
        layerId="far"
        stars={FAR_STARS}
        driftDurationSec={52}
        opacityClass={LAYER_OPACITY_CLASSES.far}
      />
      <StarLayer
        layerId="near"
        stars={NEAR_STARS}
        driftDurationSec={34}
        opacityClass={LAYER_OPACITY_CLASSES.near}
      />
    </div>
  );
}
