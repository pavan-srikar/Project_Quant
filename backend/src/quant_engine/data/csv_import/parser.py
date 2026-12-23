"""Safe parser for uploaded CSV, TSV, Parquet, and ZIP candle archives."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import polars as pl

MAX_UPLOAD_BYTES = 100 * 1024 * 1024  # 100 MiB raw upload cap
MAX_UNZIPPED_BYTES = 250 * 1024 * 1024  # 250 MiB zip-bomb guard
SUPPORTED_EXTENSIONS = (".csv", ".tsv", ".txt", ".parquet", ".zip")


def _extract_zip_payload(raw_bytes: bytes) -> tuple[str, bytes]:
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        candidates = [
            info
            for info in zf.infolist()
            if not info.is_dir()
            and not Path(info.filename).name.startswith(".")
            and Path(info.filename).suffix.lower() in (".csv", ".tsv", ".txt", ".parquet")
        ]
        if not candidates:
            raise ValueError("ZIP archive contains no CSV, TSV, TXT, or Parquet file.")
        chosen = sorted(candidates, key=lambda c: c.file_size, reverse=True)[0]
        # Reject suspicious paths and zip bombs
        if ".." in Path(chosen.filename).parts:
            raise ValueError("ZIP archive contains an unsafe file path.")
        if chosen.file_size > MAX_UNZIPPED_BYTES:
            limit_mb = MAX_UNZIPPED_BYTES // (1024 * 1024)
            raise ValueError(f"Extracted file '{chosen.filename}' exceeds {limit_mb} MB limit.")
        with zf.open(chosen, "r") as fh:
            data = fh.read(MAX_UNZIPPED_BYTES + 1)
        if len(data) > MAX_UNZIPPED_BYTES:
            raise ValueError("Extracted ZIP content exceeds uncompressed size limit.")
        return Path(chosen.filename).name, data


def _sniff_delimiter(sample_text: str) -> str:
    first_line = next((ln for ln in sample_text.splitlines() if ln.strip()), "")
    counts = {sep: first_line.count(sep) for sep in (",", ";", "\t")}
    best_sep, best_count = max(counts.items(), key=lambda kv: kv[1])
    return best_sep if best_count > 0 else ","


def _looks_headerless(first_line: str, sep: str) -> bool:
    tokens = [t.strip().strip('"') for t in first_line.split(sep)]
    if len(tokens) < 5:
        return False
    first = tokens[0].replace("-", "").replace(":", "").replace(" ", "").replace("/", "")
    return first.isdigit() and len(first) >= 8


def _parse_csv_bytes(raw_bytes: bytes, *, ext: str) -> tuple[pl.DataFrame, bool]:
    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw_bytes.decode("latin-1")

    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        raise ValueError("Uploaded file is empty.")

    sep = "\t" if ext == ".tsv" else _sniff_delimiter(text[:4096])
    headerless = _looks_headerless(lines[0], sep)
    buf = io.BytesIO(text.encode("utf-8"))
    df = pl.read_csv(
        buf,
        separator=sep,
        has_header=not headerless,
        infer_schema_length=5000,
        try_parse_dates=False,
        truncate_ragged_lines=True,
        ignore_errors=True,
    )
    if headerless:
        names = ["ts", "open", "high", "low", "close", "volume", "quote_volume", "trade_count"]
        rename_map = {col: names[i] for i, col in enumerate(df.columns) if i < len(names)}
        df = df.rename(rename_map)
    # Strip surrounding angle brackets / whitespace (MT4/MT5 uses <DATE>,<TIME>,<OPEN>,...)
    df = df.rename({c: c.strip().strip("<>").strip() for c in df.columns})
    return df, headerless


def parse_upload_bytes(filename: str, raw_bytes: bytes) -> tuple[str, pl.DataFrame, bool]:
    """Parse uploaded CSV/TSV/Parquet/ZIP bytes into a raw Polars DataFrame.

    Returns (effective_filename, raw_df, was_headerless).
    """
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise ValueError(f"Upload exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit.")
    if not raw_bytes:
        raise ValueError("Uploaded file is empty.")

    eff_name = Path(filename or "upload.csv").name
    ext = Path(eff_name).suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError(
            f"Unsupported file type '{ext}'. Allowed: {', '.join(SUPPORTED_EXTENSIONS)}"
        )

    payload = raw_bytes
    if ext == ".zip":
        eff_name, payload = _extract_zip_payload(raw_bytes)
        ext = Path(eff_name).suffix.lower()

    if ext == ".parquet":
        return eff_name, pl.read_parquet(io.BytesIO(payload)), False

    df, headerless = _parse_csv_bytes(payload, ext=ext)
    return eff_name, df, headerless
