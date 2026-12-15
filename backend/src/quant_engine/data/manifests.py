"""JSON data manifests and survivorship-aware universe snapshots."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

from pydantic import BaseModel, Field

from quant_engine.data.contracts import manifest_dir_path


class DataManifestEntry(BaseModel):
    """Metadata for one ingested candle partition (maps 1:1 to Phase 3 data_manifest table)."""

    venue: str
    venue_symbol: str
    interval: str
    month: str
    sha256: str
    first_bar_ts: int | None
    last_bar_ts: int | None
    bar_count: int
    gap_count: int
    status: str = "ready"


class DataManifestFile(BaseModel):
    """Top-level manifest index stored at data/manifests/data_manifest.json."""

    version: int = 1
    entries: dict[str, DataManifestEntry] = Field(default_factory=dict)

    @staticmethod
    def key_for(venue: str, venue_symbol: str, interval: str, month: str) -> str:
        return f"{venue}:{venue_symbol}:{interval}:{month}"


class UniverseSnapshot(BaseModel):
    """Survivorship-aware symbol presence for a (month, venue) pair."""

    month: str
    venue: str
    venue_symbols: list[str] = Field(default_factory=list)


class UniverseSnapshotsFile(BaseModel):
    """Top-level universe snapshots stored at data/manifests/universe_snapshots.json."""

    version: int = 1
    snapshots: dict[str, UniverseSnapshot] = Field(default_factory=dict)

    @staticmethod
    def key_for(month: str, venue: str) -> str:
        return f"{month}:{venue}"


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(f".{path.name}.tmp.{os.getpid()}")
    try:
        with tmp_path.open("w", encoding="utf-8") as fh:
            fh.write(content)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()


def load_data_manifest(data_dir: Path) -> DataManifestFile:
    """Load data_manifest.json, returning an empty manifest if absent."""
    path = manifest_dir_path(data_dir) / "data_manifest.json"
    if not path.exists():
        return DataManifestFile()
    return DataManifestFile.model_validate_json(path.read_text(encoding="utf-8"))


def save_data_manifest(data_dir: Path, manifest: DataManifestFile) -> Path:
    """Atomically write data_manifest.json with sorted keys for deterministic hashes."""
    sorted_entries = {k: manifest.entries[k] for k in sorted(manifest.entries)}
    canonical = DataManifestFile(version=manifest.version, entries=sorted_entries)
    path = manifest_dir_path(data_dir) / "data_manifest.json"
    _atomic_write_text(path, canonical.model_dump_json(indent=2) + "\n")
    return path


def derive_universe_snapshots(manifest: DataManifestFile) -> UniverseSnapshotsFile:
    """Derive monthly universe snapshots strictly from ready archive presence."""
    grouped: dict[tuple[str, str], set[str]] = {}
    for entry in manifest.entries.values():
        if entry.status != "ready" or entry.bar_count <= 0:
            continue
        grouped.setdefault((entry.month, entry.venue), set()).add(entry.venue_symbol)

    snapshots: dict[str, UniverseSnapshot] = {}
    for (month, venue), symbols in sorted(grouped.items()):
        key = UniverseSnapshotsFile.key_for(month, venue)
        snapshots[key] = UniverseSnapshot(
            month=month,
            venue=venue,
            venue_symbols=sorted(symbols),
        )
    return UniverseSnapshotsFile(snapshots=snapshots)


def save_universe_snapshots(data_dir: Path, snapshots: UniverseSnapshotsFile) -> Path:
    """Atomically write universe_snapshots.json."""
    path = manifest_dir_path(data_dir) / "universe_snapshots.json"
    _atomic_write_text(path, snapshots.model_dump_json(indent=2) + "\n")
    return path


def load_universe_snapshots(data_dir: Path) -> UniverseSnapshotsFile:
    """Load universe_snapshots.json, returning empty if absent."""
    path = manifest_dir_path(data_dir) / "universe_snapshots.json"
    if not path.exists():
        return UniverseSnapshotsFile()
    return UniverseSnapshotsFile.model_validate_json(path.read_text(encoding="utf-8"))


def record_manifest_entry(data_dir: Path, entry: DataManifestEntry) -> tuple[Path, Path]:
    """Upsert a manifest entry and rebuild universe_snapshots.json atomically."""
    manifest = load_data_manifest(data_dir)
    key = DataManifestFile.key_for(entry.venue, entry.venue_symbol, entry.interval, entry.month)
    manifest.entries[key] = entry
    manifest_path = save_data_manifest(data_dir, manifest)
    snapshots = derive_universe_snapshots(manifest)
    snapshots_path = save_universe_snapshots(data_dir, snapshots)
    return manifest_path, snapshots_path


def compute_manifest_hash(manifest: DataManifestFile) -> str:
    """Compute deterministic SHA-256 over the canonical manifest JSON."""
    sorted_entries = {k: manifest.entries[k] for k in sorted(manifest.entries)}
    canonical = DataManifestFile(version=manifest.version, entries=sorted_entries)
    return hashlib.sha256(canonical.model_dump_json().encode("utf-8")).hexdigest()
