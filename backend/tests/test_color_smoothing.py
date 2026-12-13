import pytest

from app.color_smoothing import ColorSmoothing
from app.settings_manager import SmoothingSettings


def test_linear_smoothing_eases_before_snapping_to_target():
    """Ported from Hyperion's performLinear(): midway through the settling
    window the output should be partway between previous and target, not
    already equal to either endpoint; once the window has fully elapsed the
    very next tick must land exactly on the target (writeDirect fallback).
    """
    captured: list[tuple[int, int, int]] = []
    settings = SmoothingSettings(type="linear", time_ms=100, update_frequency_hz=50)
    sm = ColorSmoothing(settings, led_count=1, on_output=lambda c: captured.append(c[0]))

    # The very first frame ever written has no history to ease from (same as
    # Hyperion's write(): "_previousValues.empty()" seeds previous=target), so
    # establish a black baseline first, then set a new target to actually ease toward.
    sm.update_target([(0, 0, 0)], _now=0)
    sm.update_target([(255, 255, 255)], _now=10_000)
    sm._tick(_now=60_000)  # partway through the new 100ms settling window
    assert captured
    r, g, b = captured[-1]
    assert 0 < r < 255 and r == g == b

    sm._tick(_now=150_000)  # settling window (ends at 110_000us) now fully elapsed
    assert captured[-1] == (255, 255, 255)


def test_decay_smoothing_fades_in_rather_than_snapping():
    """Ported from interpolateFrame(): when the accumulated frame weight
    within the window is still below 1.0 (i.e. right at the start of a new
    window), Hyperion deliberately does NOT normalize up to the target -
    the color fades in smoothly instead of jumping, exactly mirroring
    LinearColorSmoothing::interpolateFrame's `inv_fs` clamp.
    """
    captured: list[tuple[int, int, int]] = []
    settings = SmoothingSettings(type="decay", time_ms=200, update_frequency_hz=50, interpolation_rate_hz=50, decay=1.0, dithering=False)
    sm = ColorSmoothing(settings, led_count=1, on_output=lambda c: captured.append(c[0]))

    sm.update_target([(0, 0, 0)], _now=0)
    sm.update_target([(200, 0, 0)], _now=50_000)
    sm._tick(_now=60_000)

    assert captured
    # weight contributed by the most recent 10ms slice of a 200ms window is
    # 10/200 = 0.05, so the red channel fades in to 200 * 0.05 = 10, not 200.
    assert captured[-1] == (10, 0, 0)


def test_dithering_diffuses_rounding_error_over_many_frames():
    """Ported from assembleAndDitherFrame(): a fractional mean color value
    should not be truncated the same way every frame - the residual error
    must be carried forward so the long-run average tracks the true
    fractional value instead of being biased low.
    """
    sm = ColorSmoothing(SmoothingSettings(type="decay", dithering=True), led_count=1, on_output=lambda c: None)
    sm._target_values = [(0, 0, 0)]  # only its length is used by assembleAndDitherFrame
    sm._mean_values = [100.6, 0.0, 0.0]

    outputs = []
    for _ in range(20):
        sm._assemble_and_dither_frame()
        outputs.append(sm._previous_values[0][0])

    assert outputs[0] == 101  # first rounding: 100.6 -> 101, residual -0.4
    assert outputs[1] == 100  # 100.6 + (-0.4) = 100.2 -> 100
    assert set(outputs) <= {100, 101}
    assert sum(outputs) / len(outputs) == pytest.approx(100.6, abs=0.05)


def test_output_delay_holds_back_frames_by_n():
    captured: list[tuple[int, int, int]] = []
    sm = ColorSmoothing(SmoothingSettings(output_delay=2), led_count=1, on_output=lambda c: captured.append(c[0]))

    sm._emit([(1, 1, 1)])
    sm._emit([(2, 2, 2)])
    assert captured == []

    sm._emit([(3, 3, 3)])
    assert captured == [(1, 1, 1)]

    sm._emit([(4, 4, 4)])
    assert captured == [(1, 1, 1), (2, 2, 2)]


def test_update_target_resets_state_on_led_count_change():
    sm = ColorSmoothing(SmoothingSettings(), led_count=5, on_output=lambda c: None)
    sm.update_target([(9, 9, 9)], _now=0)  # only 1 color now, was sized for 5
    assert len(sm._previous_values) == 1
    assert len(sm._target_values) == 1


def test_tick_before_any_target_is_a_noop():
    sm = ColorSmoothing(SmoothingSettings(), led_count=1, on_output=lambda c: pytest.fail("should not emit"))
    sm._tick(_now=0)  # no update_target() called yet - must not crash or emit
