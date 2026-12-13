import json

import pytest

from app.settings_manager import LedLayoutSettings, PowerSettings, Settings, SettingsManager


def test_led_layout_validate_passes_for_correct_sum():
    layout = LedLayoutSettings(total_leds=56, top=16, bottom=16, left=12, right=12)
    layout.validate()  # should not raise


def test_led_layout_validate_fails_for_incorrect_sum():
    layout = LedLayoutSettings(total_leds=60, top=16, bottom=16, left=12, right=12)
    with pytest.raises(ValueError):
        layout.validate()


def test_settings_roundtrip_to_from_dict():
    settings = Settings()
    settings.led_layout.total_leds = 64
    data = settings.to_dict()
    restored = Settings.from_dict(data)
    assert restored.led_layout.total_leds == 64


def test_settings_manager_persists_across_instances(tmp_path):
    path = tmp_path / "settings.json"
    manager = SettingsManager(path)
    manager.update(led_layout={"total_leds": 48, "top": 14, "bottom": 14, "left": 10, "right": 10})

    reloaded = SettingsManager(path)
    assert reloaded.settings.led_layout.total_leds == 48
    assert json.loads(path.read_text())["led_layout"]["total_leds"] == 48


def test_settings_manager_rejects_invalid_layout_update(tmp_path):
    manager = SettingsManager(tmp_path / "settings.json")
    with pytest.raises(ValueError):
        manager.update(led_layout={"total_leds": 100, "top": 16, "bottom": 16, "left": 12, "right": 12})


def test_settings_manager_falls_back_to_defaults_on_corrupt_file(tmp_path):
    path = tmp_path / "settings.json"
    path.write_text("{not valid json", encoding="utf-8")
    manager = SettingsManager(path)
    assert manager.settings.led_layout.total_leds == LedLayoutSettings().total_leds


def test_power_settings_flags_overdraw_for_too_many_leds():
    power = PowerSettings(supply_voltage=5.0, supply_max_amps=2.0, max_amps_per_led=0.06)
    assert power.is_within_supply(30) is True
    assert power.is_within_supply(60) is False
