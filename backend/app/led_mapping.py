"""Maps screen-edge analysis zones onto physical LED indices.

The number of zones always equals led_layout.total_leds (minus disabled
sides). Side LED counts are read from settings and are NOT assumed equal.
"""
from __future__ import annotations

from dataclasses import dataclass
from enum import Enum

from app.settings_manager import LedLayoutSettings


class Side(str, Enum):
    TOP = "top"
    RIGHT = "right"
    BOTTOM = "bottom"
    LEFT = "left"


@dataclass(frozen=True)
class Zone:
    """One analysis zone: a fractional slice of a given screen edge."""

    side: Side
    position_on_side: int  # 0-indexed position along that side, in traversal order
    count_on_side: int
    led_index: int  # final index into the physical LED strip array


def _physical_ring(layout: LedLayoutSettings) -> list[tuple[Side, int]]:
    """Builds the single continuous clockwise loop of (side, position_on_side)
    pairs around the perimeter, starting arbitrarily at the top-left corner.

    `position_on_side` always runs left->right (top/bottom) or top->bottom
    (left/right), same convention the frontend diagram uses to place dots.
    Walking the perimeter clockwise from the top-left corner therefore
    means: top forward, right forward, then - having turned the corner -
    bottom and left are each walked in the *opposite* of their own
    position_on_side direction, since their position-0 end is not where a
    clockwise walk from top-left arrives. Disabled sides are left out
    entirely, so the ring simply skips straight to the next enabled side.
    """
    side_counts = layout.side_counts()
    enabled = layout.sides_enabled
    ring: list[tuple[Side, int]] = []
    if enabled.get("top", True):
        ring += [(Side.TOP, p) for p in range(side_counts["top"])]
    if enabled.get("right", True):
        ring += [(Side.RIGHT, p) for p in range(side_counts["right"])]
    if enabled.get("bottom", True):
        ring += [(Side.BOTTOM, p) for p in range(side_counts["bottom"] - 1, -1, -1)]
    if enabled.get("left", True):
        ring += [(Side.LEFT, p) for p in range(side_counts["left"] - 1, -1, -1)]
    return ring


# Ring index each start corner corresponds to, given a ring built as
# top(fwd) + right(fwd) + bottom(rev) + left(rev): the first element of
# each side's segment is exactly the physical corner where that segment
# begins when walking clockwise from top-left.
def _start_ring_index(layout: LedLayoutSettings) -> int:
    side_counts = layout.side_counts()
    enabled = layout.sides_enabled
    top_len = side_counts["top"] if enabled.get("top", True) else 0
    right_len = side_counts["right"] if enabled.get("right", True) else 0
    bottom_len = side_counts["bottom"] if enabled.get("bottom", True) else 0
    offsets = {
        "top-left": 0,
        "top-right": top_len,
        "bottom-right": top_len + right_len,
        "bottom-left": top_len + right_len + bottom_len,
    }
    return offsets.get(layout.start_position, 0)


def build_zone_map(layout: LedLayoutSettings) -> list[Zone]:
    """Builds the ordered list of Zones covering every enabled side.

    Walks the single physical perimeter loop (see `_physical_ring`) starting
    at the chosen corner, in the chosen rotational direction, so led_index
    always increases along one continuous, non-crossing path around the
    screen - regardless of which corner/direction was picked.

    len(result) == layout.total_leds (validated by layout.validate()).
    """
    layout.validate()

    ring = _physical_ring(layout)
    if not ring:
        return []

    side_counts = layout.side_counts()
    start = _start_ring_index(layout) % len(ring)
    step = -1 if layout.direction == "counter-clockwise" else 1

    zones: list[Zone] = []
    for i in range(len(ring)):
        side, position = ring[(start + i * step) % len(ring)]
        led_index = (i + layout.index_offset) % layout.total_leds
        zones.append(Zone(side=side, position_on_side=position, count_on_side=side_counts[side.value], led_index=led_index))

    if len(zones) != layout.total_leds:
        raise ValueError(
            f"Constructed {len(zones)} zones but layout expects {layout.total_leds} total LEDs"
        )
    return zones


_DISTRIBUTE_TIE_ORDER: list[str] = ["top", "right", "bottom", "left"]


def distribute_sides_by_aspect(
    total_leds: int,
    aspect_ratio: float,
    enabled: dict[str, bool] | None = None,
) -> dict[str, int]:
    """Proportionally splits total_leds across the four sides so that the
    LED pitch is roughly uniform around a monitor of the given aspect
    ratio (width / height): horizontal sides (top+bottom) share weight
    `aspect_ratio`, vertical sides (left+right) share weight 1.0. Disabled
    sides always get 0 and their share goes to the remaining enabled
    sides. Uses the largest-remainder method so the result always sums to
    exactly total_leds.
    """
    if total_leds <= 0:
        raise ValueError("total_leds must be a positive integer")

    enabled = enabled or {"top": True, "bottom": True, "left": True, "right": True}
    weights = {
        "top": aspect_ratio if enabled.get("top", True) else 0.0,
        "bottom": aspect_ratio if enabled.get("bottom", True) else 0.0,
        "left": 1.0 if enabled.get("left", True) else 0.0,
        "right": 1.0 if enabled.get("right", True) else 0.0,
    }
    total_weight = sum(weights.values())
    if total_weight <= 0:
        return {side: 0 for side in weights}

    exact = {side: total_leds * w / total_weight for side, w in weights.items()}
    result = {side: int(v) for side, v in exact.items()}  # floor
    remainder = total_leds - sum(result.values())

    remainders = sorted(
        _DISTRIBUTE_TIE_ORDER,
        key=lambda side: (-(exact[side] - result[side]), _DISTRIBUTE_TIE_ORDER.index(side)),
    )
    for side in remainders:
        if remainder <= 0:
            break
        if weights[side] <= 0:
            continue
        result[side] += 1
        remainder -= 1

    return result


def zones_by_side(zones: list[Zone]) -> dict[str, list[Zone]]:
    grouped: dict[str, list[Zone]] = {}
    for zone in zones:
        grouped.setdefault(zone.side.value, []).append(zone)
    return grouped


def led_order_colors(zones: list[Zone], zone_colors: list[tuple[int, int, int]]) -> list[tuple[int, int, int]]:
    """Reorders a list of RGB colors (one per zone, in zone-traversal order)
    into physical LED-index order, ready to hand to the DDP client.
    """
    if len(zones) != len(zone_colors):
        raise ValueError(f"Expected {len(zones)} colors, got {len(zone_colors)}")
    result: list[tuple[int, int, int] | None] = [None] * len(zones)
    for zone, color in zip(zones, zone_colors):
        result[zone.led_index] = color
    if any(c is None for c in result):
        raise ValueError("led_index mapping left gaps in the LED array")
    return result  # type: ignore[return-value]
