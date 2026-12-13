import requests

from app.wled_client import WledClient


class FakeResponse:
    def __init__(self, json_data, status=200):
        self._json = json_data
        self.status_code = status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"status {self.status_code}")

    def json(self):
        return self._json


def test_is_reachable_true_when_info_returns(monkeypatch):
    monkeypatch.setattr(requests, "get", lambda url, timeout: FakeResponse({"name": "WLED", "ver": "0.14"}))
    client = WledClient("10.0.0.5")
    assert client.is_reachable() is True


def test_is_reachable_false_on_connection_error(monkeypatch):
    def raise_conn_error(url, timeout):
        raise requests.ConnectionError("unreachable")

    monkeypatch.setattr(requests, "get", raise_conn_error)
    client = WledClient("10.0.0.5")
    assert client.is_reachable() is False


def test_get_info_parses_fields(monkeypatch):
    monkeypatch.setattr(
        requests,
        "get",
        lambda url, timeout: FakeResponse(
            {"name": "Ambient", "ver": "0.14.4", "leds": {"count": 56}, "uptime": 1234, "live": True}
        ),
    )
    client = WledClient("10.0.0.5")
    info = client.get_info()
    assert info.led_count == 56
    assert info.live is True


def test_set_solid_color_sends_expected_payload(monkeypatch):
    captured = {}

    def fake_post(url, json, timeout):
        captured["url"] = url
        captured["json"] = json
        return FakeResponse({"success": True})

    monkeypatch.setattr(requests, "post", fake_post)
    client = WledClient("10.0.0.5")
    client.set_solid_color((10, 20, 30))
    assert captured["json"]["seg"][0]["col"] == [[10, 20, 30]]
