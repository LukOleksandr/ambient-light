import pytest

from app.led_mapping import build_zone_map, distribute_sides_by_aspect, led_order_colors, zones_by_side
from app.settings_manager import LedLayoutSettings


def test_build_zone_map_total_matches_led_count():
    layout = LedLayoutSettings(total_leds=56, top=16, bottom=16, left=12, right=12)
    zones = build_zone_map(layout)
    assert len(zones) == 56


@pytest.mark.parametrize(
    "total,top,bottom,left,right",
    [
        (54, 15, 15, 12, 12),
        (41, 11, 10, 10, 10),  # odd total
        (1, 1, 0, 0, 0),
        (7, 2, 2, 1, 2),  # odd, unequal distribution
    ],
)
def test_build_zone_map_handles_arbitrary_and_odd_distributions(total, top, bottom, left, right):
    layout = LedLayoutSettings(total_leds=total, top=top, bottom=bottom, left=left, right=right)
    zones = build_zone_map(layout)
    assert len(zones) == total
    assert sorted(z.led_index for z in zones) == list(range(total))


def test_zone_count_per_side_is_not_assumed_equal():
    layout = LedLayoutSettings(total_leds=40, top=20, bottom=5, left=5, right=10)
    zones = build_zone_map(layout)
    grouped = zones_by_side(zones)
    assert len(grouped["top"]) == 20
    assert len(grouped["bottom"]) == 5
    assert len(grouped["left"]) == 5
    assert len(grouped["right"]) == 10


def test_disabled_side_is_excluded_and_total_reduced_accordingly():
    layout = LedLayoutSettings(
        total_leds=32,
        top=16,
        bottom=16,
        left=0,
        right=0,
        sides_enabled={"top": True, "bottom": True, "left": False, "right": False},
    )
    zones = build_zone_map(layout)
    assert len(zones) == 32
    assert all(z.side.value in ("top", "bottom") for z in zones)


def test_invalid_layout_sum_mismatch_raises():
    layout = LedLayoutSettings(total_leds=60, top=16, bottom=16, left=12, right=12)  # sums to 56, not 60
    with pytest.raises(ValueError):
        build_zone_map(layout)


def test_changing_led_count_at_runtime_produces_new_mapping():
    layout_a = LedLayoutSettings(total_leds=60, top=18, bottom=18, left=12, right=12)
    layout_b = LedLayoutSettings(total_leds=54, top=16, bottom=16, left=11, right=11)
    zones_a = build_zone_map(layout_a)
    zones_b = build_zone_map(layout_b)
    assert len(zones_a) == 60
    assert len(zones_b) == 54


def test_led_order_colors_reorders_by_led_index():
    layout = LedLayoutSettings(total_leds=4, top=2, bottom=2, left=0, right=0)
    zones = build_zone_map(layout)
    zone_colors = [(i, i, i) for i in range(4)]
    led_colors = led_order_colors(zones, zone_colors)
    assert len(led_colors) == 4
    reconstructed = {z.led_index: zc for z, zc in zip(zones, zone_colors)}
    for idx, color in enumerate(led_colors):
        assert color == reconstructed[idx]


def test_led_order_colors_rejects_mismatched_length():
    layout = LedLayoutSettings(total_leds=4, top=4, bottom=0, left=0, right=0)
    zones = build_zone_map(layout)
    with pytest.raises(ValueError):
        led_order_colors(zones, [(0, 0, 0)] * 3)


def test_index_offset_rotates_mapping():
    layout = LedLayoutSettings(total_leds=4, top=4, bottom=0, left=0, right=0, index_offset=1)
    zones = build_zone_map(layout)
    assert [z.led_index for z in zones] == [1, 2, 3, 0]


def _led_at(zones, side, position):
    for z in zones:
        if z.side.value == side and z.position_on_side == position:
            return z.led_index
    raise AssertionError(f"no zone at {side} #{position}")


@pytest.mark.parametrize(
    "start_position,direction",
    [
        ("top-left", "clockwise"),
        ("top-left", "counter-clockwise"),
        ("top-right", "clockwise"),
        ("top-right", "counter-clockwise"),
        ("bottom-right", "clockwise"),
        ("bottom-right", "counter-clockwise"),
        ("bottom-left", "clockwise"),
        ("bottom-left", "counter-clockwise"),
    ],
)
def test_build_zone_map_is_one_continuous_non_crossing_loop(start_position, direction):
    """For every start corner / direction, led_index must increase along a
    single walk around the physical perimeter: consecutive LEDs are always
    physically adjacent (same side, next position, or the next side's
    first/last position at the corner they share) - never a jump across
    the strip to an unrelated point, which is what a reversed-direction bug
    on one side would produce.
    """
    layout = LedLayoutSettings(
        total_leds=61, top=18, right=12, bottom=20, left=11, start_position=start_position, direction=direction
    )
    zones = build_zone_map(layout)
    by_index = {z.led_index: z for z in zones}

    corner_of = {  # (side, position) at each of the 4 physical corners
        "top-left": [("top", 0), ("left", 0)],
        "top-right": [("top", layout.top - 1), ("right", 0)],
        "bottom-right": [("bottom", layout.bottom - 1), ("right", layout.right - 1)],
        "bottom-left": [("bottom", 0), ("left", layout.left - 1)],
    }

    for i in range(layout.total_leds):
        cur, nxt = by_index[i], by_index[(i + 1) % layout.total_leds]
        if cur.side == nxt.side:
            assert abs(cur.position_on_side - nxt.position_on_side) == 1
        else:
            # Crossing a corner: both zones must sit at the same physical corner.
            pair = {(cur.side.value, cur.position_on_side), (nxt.side.value, nxt.position_on_side)}
            assert any(set(corners) == pair for corners in corner_of.values())

    # LED 0 must physically sit at the chosen start corner.
    first = by_index[0]
    assert any((first.side.value, first.position_on_side) in corners for corners in [corner_of[start_position]])


@pytest.mark.parametrize(
    "total_leds,aspect_ratio",
    [
        (56, 16 / 9),
        (60, 1.0),
        (41, 4.0),
        (4, 1.0),
        (1, 1.0),
        (70, 0.3),
    ],
)
def test_distribute_sides_by_aspect_sums_to_total(total_leds, aspect_ratio):
    result = distribute_sides_by_aspect(total_leds, aspect_ratio)
    assert sum(result.values()) == total_leds
    assert set(result.keys()) == {"top", "bottom", "left", "right"}
    assert all(v >= 0 for v in result.values())


def test_distribute_sides_by_aspect_symmetric_square():
    result = distribute_sides_by_aspect(60, aspect_ratio=1.0)
    assert abs(result["top"] - result["bottom"]) <= 1
    assert abs(result["left"] - result["right"]) <= 1
    assert abs(result["top"] - result["left"]) <= 1


def test_distribute_sides_by_aspect_extreme_ratio_favors_horizontal():
    result = distribute_sides_by_aspect(60, aspect_ratio=4.0)
    assert result["top"] > result["left"]
    assert result["bottom"] > result["right"]


def test_distribute_sides_by_aspect_disabled_side_gets_zero():
    result = distribute_sides_by_aspect(
        40, aspect_ratio=16 / 9, enabled={"top": True, "bottom": True, "left": False, "right": True}
    )
    assert result["left"] == 0
    assert sum(result.values()) == 40


def test_distribute_sides_by_aspect_non_divisible_total():
    result = distribute_sides_by_aspect(41, aspect_ratio=16 / 9)
    assert sum(result.values()) == 41


def test_distribute_sides_by_aspect_rejects_non_positive_total():
    with pytest.raises(ValueError):
        distribute_sides_by_aspect(0, aspect_ratio=1.0)
