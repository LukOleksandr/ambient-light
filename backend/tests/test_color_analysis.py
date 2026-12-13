import numpy as np
import pytest

from app.color_analysis import ColorAlgorithm, analyze_frame, detect_black_bars
from app.led_mapping import Side, Zone


def make_solid_frame(color: tuple[int, int, int], size: int = 40) -> np.ndarray:
    frame = np.zeros((size, size, 3), dtype=np.uint8)
    frame[:, :, 0] = color[0]
    frame[:, :, 1] = color[1]
    frame[:, :, 2] = color[2]
    return frame


@pytest.mark.parametrize("algorithm", [ColorAlgorithm.AVERAGE, ColorAlgorithm.MEDIAN, ColorAlgorithm.WEIGHTED_AVERAGE])
def test_solid_frame_all_algorithms_match_solid_color(algorithm):
    frame = make_solid_frame((120, 60, 200))
    zones = [Zone(side=Side.TOP, position_on_side=i, count_on_side=4, led_index=i) for i in range(4)]
    colors = analyze_frame(frame, zones, algorithm=algorithm, edge_depth_fraction=0.2)
    assert len(colors) == 4
    for c in colors:
        assert c == (120, 60, 200)


def test_analyze_frame_zone_count_matches_requested_zones():
    frame = np.random.default_rng(0).integers(0, 255, size=(100, 100, 3), dtype=np.uint8)
    for n in (1, 7, 13, 56, 64):
        zones = [Zone(side=Side.TOP, position_on_side=i, count_on_side=n, led_index=i) for i in range(n)]
        colors = analyze_frame(frame, zones)
        assert len(colors) == n


def test_weighted_average_favors_saturated_pixels_over_gray():
    frame = np.zeros((20, 20, 3), dtype=np.uint8)
    frame[:, :10, :] = [128, 128, 128]  # gray half
    frame[:, 10:, :] = [255, 0, 0]  # saturated red half
    zones = [Zone(side=Side.TOP, position_on_side=0, count_on_side=1, led_index=0)]
    avg = analyze_frame(frame, zones, algorithm=ColorAlgorithm.AVERAGE, edge_depth_fraction=1.0)[0]
    weighted = analyze_frame(frame, zones, algorithm=ColorAlgorithm.WEIGHTED_AVERAGE, edge_depth_fraction=1.0)[0]
    assert weighted[0] > avg[0]  # weighted pulls further toward the saturated red


def test_detect_black_bars_finds_letterbox():
    frame = np.full((100, 100, 3), 200, dtype=np.uint8)
    frame[:10, :, :] = 0
    frame[-15:, :, :] = 0
    top, bottom = detect_black_bars(frame, threshold=16)
    assert top == 10
    assert bottom == 15


def test_detect_black_bars_none_for_bright_frame():
    frame = np.full((50, 50, 3), 200, dtype=np.uint8)
    top, bottom = detect_black_bars(frame)
    assert top == 0
    assert bottom == 0
