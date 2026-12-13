import socket

from app.ddp_client import (
    DDP_HEADER_LEN,
    DdpClient,
    build_ddp_packet,
    colors_to_rgb_bytes,
    split_into_packets,
)


def test_colors_to_rgb_bytes_dynamic_size():
    for n in (1, 5, 56, 120):
        colors = [(1, 2, 3)] * n
        data = colors_to_rgb_bytes(colors)
        assert len(data) == n * 3


def test_colors_to_rgb_bytes_clamps_out_of_range():
    data = colors_to_rgb_bytes([(-10, 300, 128)])
    assert data == bytes([0, 255, 128])


def test_build_ddp_packet_header_length_and_fields():
    packet = build_ddp_packet(b"\x01\x02\x03", offset=0, sequence=3, is_final=True)
    assert len(packet) == DDP_HEADER_LEN + 3
    assert packet[1] == 3  # sequence
    assert packet[2] == 0x01  # data type RGB
    data_len = (packet[8] << 8) | packet[9]
    assert data_len == 3


def test_split_into_packets_single_chunk_for_small_payload():
    rgb = colors_to_rgb_bytes([(1, 1, 1)] * 10)
    packets = split_into_packets(rgb)
    assert len(packets) == 1
    assert packets[0][0] & 0x01  # push/final flag set


def test_split_into_packets_multiple_chunks_for_large_led_count():
    rgb = colors_to_rgb_bytes([(1, 1, 1)] * 600)  # 1800 bytes > 1440 max
    packets = split_into_packets(rgb)
    assert len(packets) == 2
    assert not (packets[0][0] & 0x01)  # first packet not final
    assert packets[1][0] & 0x01  # last packet is final


def test_ddp_client_send_succeeds_to_local_listener():
    listener = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
    listener.settimeout(1.0)

    client = DdpClient("127.0.0.1", port)
    ok = client.send_colors([(255, 0, 0), (0, 255, 0)])
    assert ok is True
    assert client.stats.packets_sent == 1
    assert client.stats.send_errors == 0

    data, _ = listener.recvfrom(1024)
    assert data[DDP_HEADER_LEN:] == bytes([255, 0, 0, 0, 255, 0])
    listener.close()
    client.close()


def test_ddp_client_handles_unreachable_host_gracefully():
    client = DdpClient("127.0.0.1", 1, send_timeout_s=0.2)  # port 1 is reserved/unlikely to be open
    ok = client.send_colors([(1, 2, 3)])
    # UDP send without a listener may still "succeed" at the socket layer (no ICMP guarantee),
    # but the call must never raise regardless of the outcome.
    assert ok in (True, False)
    client.close()
