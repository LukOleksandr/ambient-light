from app.device_manager import ConnectionState, DeviceManager
from app.wled_client import WledClient, WledInfo


class FakeWledClient(WledClient):
    def __init__(self, fail: bool = False):
        super().__init__("10.0.0.5")
        self.fail = fail

    def get_info(self):
        if self.fail:
            raise ConnectionError("device unreachable")
        return WledInfo(name="Ambient", version="0.14", led_count=56, uptime_s=10, live=True)


def test_check_once_sets_connected_on_success():
    manager = DeviceManager(FakeWledClient(fail=False))
    status = manager.check_once()
    assert status.state == ConnectionState.CONNECTED
    assert status.info.led_count == 56
    assert status.consecutive_failures == 0


def test_check_once_sets_disconnected_on_failure_and_counts_retries():
    manager = DeviceManager(FakeWledClient(fail=True))
    manager.check_once()
    status = manager.check_once()
    assert status.state == ConnectionState.DISCONNECTED
    assert status.consecutive_failures == 2
    assert status.last_error is not None


def test_recovers_after_reconnect():
    client = FakeWledClient(fail=True)
    manager = DeviceManager(client)
    manager.check_once()
    assert manager.get_status().state == ConnectionState.DISCONNECTED

    client.fail = False
    manager.check_once()
    assert manager.get_status().state == ConnectionState.CONNECTED
    assert manager.get_status().consecutive_failures == 0
