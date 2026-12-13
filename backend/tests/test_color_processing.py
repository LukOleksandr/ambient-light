from app.color_processing import TemporalSmoother, apply_brightness, apply_gamma, apply_saturation, correct_color


def test_apply_brightness_scales_and_clamps():
    assert apply_brightness((100, 100, 100), 0.5) == (50, 50, 50)
    assert apply_brightness((200, 200, 200), 2.0) == (255, 255, 255)
    assert apply_brightness((10, 10, 10), 1.0) == (10, 10, 10)


def test_apply_gamma_identity_at_one():
    assert apply_gamma((10, 128, 250), 1.0) == (10, 128, 250)


def test_apply_gamma_darkens_midtones_for_gamma_above_one():
    corrected = apply_gamma((128, 128, 128), 2.2)
    assert corrected[0] < 128


def test_apply_saturation_zero_desaturates_to_gray():
    r, g, b = apply_saturation((255, 0, 0), 0.0)
    assert r == g == b


def test_correct_color_pipeline_runs_without_error():
    result = correct_color((10, 200, 50), gamma=2.2, saturation=1.3, brightness=0.8)
    assert all(0 <= c <= 255 for c in result)


def test_temporal_smoother_first_frame_passthrough():
    smoother = TemporalSmoother(smoothing=0.5)
    colors = [(100, 100, 100), (0, 0, 0)]
    assert smoother.apply(colors) == colors


def test_temporal_smoother_eases_toward_new_value():
    smoother = TemporalSmoother(smoothing=0.5)
    smoother.apply([(0, 0, 0)])
    result = smoother.apply([(100, 100, 100)])
    assert 0 < result[0][0] < 100


def test_temporal_smoother_zero_smoothing_is_instant():
    smoother = TemporalSmoother(smoothing=0.0)
    smoother.apply([(0, 0, 0)])
    result = smoother.apply([(100, 100, 100)])
    assert result[0] == (100, 100, 100)


def test_temporal_smoother_resets_on_led_count_change():
    smoother = TemporalSmoother(smoothing=0.9)
    smoother.apply([(0, 0, 0), (0, 0, 0)])
    # LED count changed from 2 to 3 -> smoother must not crash, treats as fresh
    result = smoother.apply([(10, 10, 10), (20, 20, 20), (30, 30, 30)])
    assert result == [(10, 10, 10), (20, 20, 20), (30, 30, 30)]
