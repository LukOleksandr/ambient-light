import time

from app.diagnostics import DiagnosticsCollector, FrameMetric


def make_metric(ddp_success=True, total_ms=5.0):
    return FrameMetric(
        timestamp=time.time(),
        capture_ms=1.0,
        analysis_ms=1.0,
        processing_ms=1.0,
        ddp_send_ms=1.0,
        total_ms=total_ms,
        led_count=56,
        algorithm="average",
        ddp_success=ddp_success,
    )


def test_summary_reports_ddp_success_rate():
    collector = DiagnosticsCollector()
    for _ in range(3):
        collector.record(make_metric(ddp_success=True))
    collector.record(make_metric(ddp_success=False))
    summary = collector.summary()
    assert summary["sample_count"] == 4
    assert summary["ddp_success_rate"] == 0.75


def test_to_csv_contains_header_and_rows():
    collector = DiagnosticsCollector()
    collector.record(make_metric())
    csv_text = collector.to_csv()
    lines = csv_text.strip().splitlines()
    assert lines[0].startswith("timestamp")
    assert len(lines) == 2


def test_clear_empties_samples():
    collector = DiagnosticsCollector()
    collector.record(make_metric())
    collector.clear()
    assert collector.samples == []
    assert collector.summary()["sample_count"] == 0


def test_rolling_window_respects_max_samples():
    collector = DiagnosticsCollector(max_samples=5)
    for _ in range(10):
        collector.record(make_metric())
    assert len(collector.samples) == 5
