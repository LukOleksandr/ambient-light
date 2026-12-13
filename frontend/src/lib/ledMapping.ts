import type { LedLayoutSettings, ZonePreview } from "../api/client";
import type { Side } from "./ledGeometry";

export type { Side };

const SIDE_KEYS: Side[] = ["top", "bottom", "left", "right"];

export function activeLedSum(layout: LedLayoutSettings): number {
  return SIDE_KEYS.reduce((sum, side) => sum + (layout.sides_enabled[side] ?? true ? layout[side] : 0), 0);
}

export function isLayoutSumValid(layout: LedLayoutSettings): boolean {
  return activeLedSum(layout) === layout.total_leds;
}

/** Builds the single continuous clockwise loop of (side, position_on_side)
 * pairs around the perimeter, starting arbitrarily at the top-left corner.
 * position_on_side always runs left->right (top/bottom) or top->bottom
 * (left/right). Walking the perimeter clockwise from the top-left corner
 * means: top forward, right forward, then - having turned the corner -
 * bottom and left are each walked in the *opposite* of their own
 * position_on_side direction, since their position-0 end is not where a
 * clockwise walk from top-left arrives. Disabled sides are left out
 * entirely, so the ring simply skips straight to the next enabled side.
 */
function physicalRing(layout: LedLayoutSettings): Array<{ side: Side; position: number }> {
  const enabled = layout.sides_enabled;
  const ring: Array<{ side: Side; position: number }> = [];
  if (enabled.top ?? true) for (let p = 0; p < layout.top; p++) ring.push({ side: "top", position: p });
  if (enabled.right ?? true) for (let p = 0; p < layout.right; p++) ring.push({ side: "right", position: p });
  if (enabled.bottom ?? true) for (let p = layout.bottom - 1; p >= 0; p--) ring.push({ side: "bottom", position: p });
  if (enabled.left ?? true) for (let p = layout.left - 1; p >= 0; p--) ring.push({ side: "left", position: p });
  return ring;
}

/** Ring index each start corner corresponds to, given a ring built as
 * top(fwd) + right(fwd) + bottom(rev) + left(rev): the first element of
 * each side's segment is exactly the physical corner where that segment
 * begins when walking clockwise from top-left.
 */
function startRingIndex(layout: LedLayoutSettings): number {
  const enabled = layout.sides_enabled;
  const topLen = (enabled.top ?? true) ? layout.top : 0;
  const rightLen = (enabled.right ?? true) ? layout.right : 0;
  const bottomLen = (enabled.bottom ?? true) ? layout.bottom : 0;
  const offsets: Record<string, number> = {
    "top-left": 0,
    "top-right": topLen,
    "bottom-right": topLen + rightLen,
    "bottom-left": topLen + rightLen + bottomLen,
  };
  return offsets[layout.start_position] ?? 0;
}

/** Client-side mirror of backend/app/led_mapping.py's build_zone_map, so
 * the editor can recompute the zone map instantly on every local edit
 * instead of round-tripping to the server per click. Saving still goes
 * through the real backend endpoint, which is the source of truth and
 * re-validates independently.
 */
export function buildZonesFromLayout(layout: LedLayoutSettings): ZonePreview[] {
  if (!isLayoutSumValid(layout) || layout.total_leds <= 0) return [];

  const ring = physicalRing(layout);
  if (ring.length === 0) return [];

  const start = ((startRingIndex(layout) % ring.length) + ring.length) % ring.length;
  const step = layout.direction === "counter-clockwise" ? -1 : 1;

  const zones: ZonePreview[] = [];
  for (let i = 0; i < ring.length; i++) {
    const ringIdx = (((start + i * step) % ring.length) + ring.length) % ring.length;
    const { side, position } = ring[ringIdx];
    const ledIndex = (i + layout.index_offset) % layout.total_leds;
    zones.push({ side, position_on_side: position, led_index: ledIndex });
  }
  return zones;
}
