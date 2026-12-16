"""Phase 5 quantitative research modules (Monte Carlo & Efficient Frontier)."""

from quant_engine.research.efficient_frontier import (
    load_multi_asset_daily_returns,
    run_efficient_frontier,
)
from quant_engine.research.mixed_alignment import (
    AssetSeriesSpec,
    MixedAlignmentResult,
    build_alignment_metadata,
    load_mixed_asset_daily_returns,
)
from quant_engine.research.monte_carlo import run_monte_carlo

__all__ = [
    "AssetSeriesSpec",
    "MixedAlignmentResult",
    "build_alignment_metadata",
    "load_mixed_asset_daily_returns",
    "load_multi_asset_daily_returns",
    "run_efficient_frontier",
    "run_monte_carlo",
]
