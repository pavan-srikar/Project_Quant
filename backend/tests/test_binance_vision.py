"""Offline tests for Binance Vision ZIP ingestor, checksums, ms/us timestamps, gaps, & manifests."""

from __future__ import annotations

import hashlib
import io
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest

from quant_engine.data import (
    VENUE_BINANCE_SPOT,
    ArchiveNotFoundError,
    ChecksumMismatchError,
    compute_manifest_hash,
    count_missing_1m_gaps,
    download_month_archive,
    download_months_range,
    load_data_manifest,
    load_universe_snapshots,
    normalize_epoch_ms,
    parse_kline_zip_bytes,
    parse_rest_klines,
    raw_month_parquet_path,
    validate_venue_symbol,
)


def _make_zip_bytes(csv_text: str, filename: str = "BTCUSDT-1m-2024-01.csv") -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(filename, csv_text)
    return buf.getvalue()


def _kline_csv_row(
    ts_raw: int, open_p: float, high_p: float, low_p: float, close_p: float, vol: float = 10.0
) -> str:
    close_raw = ts_raw + 59_999 if ts_raw < 100_000_000_000_000 else ts_raw + 59_999_000
    quote_vol = vol * close_p
    return (
        f"{ts_raw},{open_p},{high_p},{low_p},{close_p},{vol},"
        f"{close_raw},{quote_vol},42,5.0,{quote_vol / 2.0},0"
    )


def test_validate_venue_symbol_rejects_app_alias() -> None:
    assert validate_venue_symbol(" btcusdt ") == "BTCUSDT"
    with pytest.raises(ValueError, match="app alias"):
        validate_venue_symbol("BTCUSD")


def test_normalize_epoch_ms_handles_sec_ms_us() -> None:
    expected_ms = 1_704_067_200_000  # 2024-01-01T00:00:00Z
    assert normalize_epoch_ms(expected_ms // 1_000) == expected_ms
    assert normalize_epoch_ms(expected_ms) == expected_ms
    assert normalize_epoch_ms(expected_ms * 1_000) == expected_ms


@pytest.mark.parametrize("use_microseconds", [False, True])
def test_parse_kline_zip_bytes_ms_and_us_and_gaps(use_microseconds: bool) -> None:
    base_ms = int(datetime(2024, 1, 1, 0, 0, tzinfo=UTC).timestamp() * 1000)
    mult = 1_000 if use_microseconds else 1
    # Bar 0 at 00:00, skip 00:01 (1 internal gap), bar 2 at 00:02, duplicate bar 2
    rows = [
        _kline_csv_row(base_ms * mult, 42000.0, 42100.0, 41950.0, 42050.0, 12.5),
        _kline_csv_row((base_ms + 120_000) * mult, 42050.0, 42200.0, 42000.0, 42150.0, 8.0),
        _kline_csv_row((base_ms + 120_000) * mult, 42050.0, 42250.0, 42000.0, 42180.0, 9.0),
    ]
    zip_bytes = _make_zip_bytes("\n".join(rows))

    df, gap_count = parse_kline_zip_bytes(zip_bytes, venue_symbol="BTCUSDT", month="2024-01")
    assert df.height == 2
    assert df.get_column("close").to_list() == [42050.0, 42180.0]
    # January has 31 * 1440 = 44640 minutes; 2 bars present -> 44638 missing bars
    assert gap_count == 44_640 - 2


def test_count_missing_1m_gaps_internal_only() -> None:
    t0 = 1_704_067_200_000
    assert count_missing_1m_gaps([t0, t0 + 60_000, t0 + 180_000]) == 1
    assert count_missing_1m_gaps([t0, t0 + 60_000, t0 + 120_000]) == 0


def test_download_never_uses_head_and_rejects_checksum_mismatch(tmp_path: Path) -> None:
    base_ms = int(datetime(2024, 1, 1, 0, 0, tzinfo=UTC).timestamp() * 1000)
    zip_bytes = _make_zip_bytes(_kline_csv_row(base_ms, 42000.0, 42100.0, 41950.0, 42050.0))
    bad_sha = "0" * 64
    methods_seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        methods_seen.append(request.method)
        if request.url.path.endswith(".CHECKSUM"):
            return httpx.Response(200, text=f"{bad_sha}  BTCUSDT-1m-2024-01.zip\n")
        return httpx.Response(200, content=zip_bytes)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        with pytest.raises(ChecksumMismatchError):
            download_month_archive("BTCUSDT", "2024-01", data_dir=tmp_path, client=client)

    assert "HEAD" not in methods_seen
    assert not raw_month_parquet_path(tmp_path, "BTCUSDT", "2024-01").exists()


def test_download_writes_atomic_parquet_and_manifests(tmp_path: Path) -> None:
    t_jan = int(datetime(2024, 1, 1, 0, 0, tzinfo=UTC).timestamp() * 1000)
    t_feb = int(datetime(2024, 2, 1, 0, 0, tzinfo=UTC).timestamp() * 1000)

    payloads: dict[str, bytes] = {
        "2024-01": _make_zip_bytes(
            _kline_csv_row(t_jan, 42000.0, 42100.0, 41900.0, 42050.0),
            "BTCUSDT-1m-2024-01.csv",
        ),
        "2024-02": _make_zip_bytes(
            _kline_csv_row(t_feb * 1_000, 43000.0, 43100.0, 42900.0, 43050.0),
            "BTCUSDT-1m-2024-02.csv",
        ),
    }

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        for month, content in payloads.items():
            if f"BTCUSDT-1m-{month}.zip.CHECKSUM" in request.url.path:
                digest = hashlib.sha256(content).hexdigest()
                return httpx.Response(200, text=f"{digest}  BTCUSDT-1m-{month}.zip\n")
            if f"BTCUSDT-1m-{month}.zip" in request.url.path:
                return httpx.Response(200, content=content)
        return httpx.Response(404)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        entries = download_months_range(
            "BTCUSDT", "2024-01", "2024-02", data_dir=tmp_path, client=client
        )
        with pytest.raises(ArchiveNotFoundError):
            download_month_archive("BTCUSDT", "2024-03", data_dir=tmp_path, client=client)

    assert len(entries) == 2
    assert raw_month_parquet_path(tmp_path, "BTCUSDT", "2024-01").exists()
    assert raw_month_parquet_path(tmp_path, "BTCUSDT", "2024-02").exists()

    manifest = load_data_manifest(tmp_path)
    assert len(manifest.entries) == 2
    initial_hash = compute_manifest_hash(manifest)
    assert len(initial_hash) == 64

    # Cache hit without force must preserve ZIP sha256 and manifest hash
    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        cached_entries = download_months_range(
            "BTCUSDT", "2024-01", "2024-02", data_dir=tmp_path, client=client
        )
    assert cached_entries == entries
    assert compute_manifest_hash(load_data_manifest(tmp_path)) == initial_hash

    snapshots = load_universe_snapshots(tmp_path)
    assert snapshots.snapshots[f"2024-01:{VENUE_BINANCE_SPOT}"].venue_symbols == ["BTCUSDT"]
    assert snapshots.snapshots[f"2024-02:{VENUE_BINANCE_SPOT}"].venue_symbols == ["BTCUSDT"]


def test_parse_rest_klines_filters_unclosed_bar() -> None:
    t0 = 1_704_067_200_000
    rows = [
        [
            t0,
            "42000",
            "42100",
            "41900",
            "42050",
            "5.0",
            t0 + 59_999,
            "210250",
            12,
            "2",
            "84100",
            "0",
        ],
        [
            t0 + 60_000,
            "42050",
            "42150",
            "42000",
            "42100",
            "1.0",
            t0 + 119_999,
            "42100",
            3,
            "0.5",
            "21050",
            "0",
        ],
    ]
    df = parse_rest_klines(rows, closed_before_ms=t0 + 90_000)
    assert df.height == 1
    assert df.get_column("close").to_list() == [42050.0]
