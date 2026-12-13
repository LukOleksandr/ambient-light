"""DDP (Distributed Display Protocol) client over UDP, used to stream RGB
frames to WLED in realtime mode. See:
https://www.3waylabs.com/ddp/ — WLED's DDP implementation expects a
10-byte header followed by raw RGB bytes, and defaults to port 4048.
"""
from __future__ import annotations

import logging
import socket
import time
from dataclasses import dataclass

logger = logging.getLogger(__name__)

DDP_HEADER_LEN = 10
DDP_MAX_DATA_LEN = 1440  # keeps each packet under typical MTU; WLED splits larger arrays itself
DDP_VERSION = 0x40  # protocol version 1 flag bits (0100 0000)
DDP_PUSH_FLAG = 0x01
DDP_DATA_TYPE_RGB = 0x01
DDP_ID_DEFAULT = 1


def build_ddp_packet(
    rgb_data: bytes,
    *,
    offset: int = 0,
    sequence: int = 0,
    is_final: bool = True,
    destination_id: int = DDP_ID_DEFAULT,
) -> bytes:
    """Builds a single DDP packet carrying up to DDP_MAX_DATA_LEN bytes of RGB data."""
    flags1 = DDP_VERSION | (DDP_PUSH_FLAG if is_final else 0x00)
    header = bytes(
        [
            flags1,
            sequence & 0x0F,
            DDP_DATA_TYPE_RGB,
            destination_id & 0xFF,
            (offset >> 24) & 0xFF,
            (offset >> 16) & 0xFF,
            (offset >> 8) & 0xFF,
            offset & 0xFF,
            (len(rgb_data) >> 8) & 0xFF,
            len(rgb_data) & 0xFF,
        ]
    )
    return header + rgb_data


def colors_to_rgb_bytes(colors: list[tuple[int, int, int]]) -> bytes:
    out = bytearray(len(colors) * 3)
    for i, (r, g, b) in enumerate(colors):
        out[i * 3] = max(0, min(255, r))
        out[i * 3 + 1] = max(0, min(255, g))
        out[i * 3 + 2] = max(0, min(255, b))
    return bytes(out)


def split_into_packets(rgb_data: bytes, sequence: int = 0, destination_id: int = DDP_ID_DEFAULT) -> list[bytes]:
    """Splits a full RGB array into one or more DDP packets, flagging the
    last one as final (push) so WLED renders the frame once fully received.
    """
    packets = []
    offset = 0
    chunks = [rgb_data[i : i + DDP_MAX_DATA_LEN] for i in range(0, len(rgb_data), DDP_MAX_DATA_LEN)] or [b""]
    for i, chunk in enumerate(chunks):
        is_final = i == len(chunks) - 1
        packets.append(
            build_ddp_packet(chunk, offset=offset, sequence=sequence, is_final=is_final, destination_id=destination_id)
        )
        offset += len(chunk)
    return packets


@dataclass
class DdpStats:
    packets_sent: int = 0
    send_errors: int = 0
    last_send_duration_s: float = 0.0
    last_error: str | None = None


class DdpClient:
    """Sends RGB frames to an ESP32/WLED device via DDP/UDP.

    UDP gives no delivery guarantee; errors here are logged and tracked in
    `stats`, not raised, so a dropped packet never crashes the ambient loop.
    """

    def __init__(self, host: str, port: int = 4048, send_timeout_s: float = 0.5):
        self.host = host
        self.port = port
        self.send_timeout_s = send_timeout_s
        self._sock: socket.socket | None = None
        self._sequence = 0
        self.stats = DdpStats()

    def _ensure_socket(self) -> socket.socket:
        if self._sock is None:
            self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self._sock.settimeout(self.send_timeout_s)
        return self._sock

    def send_colors(self, colors: list[tuple[int, int, int]]) -> bool:
        rgb_data = colors_to_rgb_bytes(colors)
        packets = split_into_packets(rgb_data, sequence=self._sequence)
        self._sequence = (self._sequence + 1) % 16

        sock = self._ensure_socket()
        start = time.perf_counter()
        try:
            for packet in packets:
                sock.sendto(packet, (self.host, self.port))
            self.stats.packets_sent += len(packets)
            self.stats.last_error = None
            return True
        except OSError as exc:
            self.stats.send_errors += 1
            self.stats.last_error = str(exc)
            logger.warning("DDP send to %s:%s failed: %s", self.host, self.port, exc)
            return False
        finally:
            self.stats.last_send_duration_s = time.perf_counter() - start

    def close(self) -> None:
        if self._sock is not None:
            self._sock.close()
            self._sock = None
