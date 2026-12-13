import type { ZonePreview } from "../api/client";
import type { Side } from "./ledMapping";

/** Shared geometry for the plain-HTML LED diagram used by both the LED
 * Layout editor and the Dashboard's read-only live preview, so the two
 * pages draw the exact same frame and LED positions. All units are percent
 * of the diagram's own container.
 */
export const INSET_X = 9;
export const INSET_Y = 13;
export const MARGIN = 3;

export function sideCounts(zones: ZonePreview[]): Record<Side, number> {
  const counts: Record<Side, number> = { top: 0, bottom: 0, left: 0, right: 0 };
  for (const z of zones) {
    const side = z.side as Side;
    counts[side] = Math.max(counts[side], z.position_on_side + 1);
  }
  return counts;
}

/** The diagram frame's own aspect ratio, derived from the per-side LED
 * counts so a strip with more LEDs on one axis visibly stretches that way.
 */
export function computeAspect(counts: Record<Side, number>): number {
  const horizCount = Math.max(counts.top, counts.bottom, 1);
  const vertCount = Math.max(counts.left, counts.right, 1);
  const hSpanFrac = (100 - 2 * (INSET_X + MARGIN)) / 100;
  const vSpanFrac = (100 - 2 * (INSET_Y + MARGIN)) / 100;
  const rawAspect = (vSpanFrac / hSpanFrac) * (horizCount / vertCount);
  return Math.min(2.4, Math.max(0.55, rawAspect));
}

/** Places a LED at fractional position t (0..1) along a side, in percent
 * of the diagram frame.
 */
export function ledPosition(side: Side, t: number): { x: number; y: number } {
  switch (side) {
    case "top":
      return { x: INSET_X + MARGIN + t * (100 - 2 * (INSET_X + MARGIN)), y: INSET_Y / 2 };
    case "bottom":
      return { x: INSET_X + MARGIN + t * (100 - 2 * (INSET_X + MARGIN)), y: 100 - INSET_Y / 2 };
    case "left":
      return { x: INSET_X / 2, y: INSET_Y + MARGIN + t * (100 - 2 * (INSET_Y + MARGIN)) };
    case "right":
      return { x: 100 - INSET_X / 2, y: INSET_Y + MARGIN + t * (100 - 2 * (INSET_Y + MARGIN)) };
  }
}

/** Default LED color: a hue gradient by strip order, with LED 0 marked
 * green - the same scheme the editor uses so an unlit/idle strip looks
 * identical on both pages.
 */
export function ledGradientColor(ledIndex: number, totalLeds: number): { background: string; boxShadow: string } {
  if (ledIndex === 0) {
    return { background: "#34d399", boxShadow: "0 0 0 3px rgba(52,211,153,.3), 0 0 12px rgba(52,211,153,.6)" };
  }
  const hue = 190 + (totalLeds > 1 ? (ledIndex / (totalLeds - 1)) * 80 : 0);
  return { background: `hsl(${hue.toFixed(0)} 85% 62%)`, boxShadow: `0 0 10px hsl(${hue.toFixed(0)} 85% 62% / 0.35)` };
}
