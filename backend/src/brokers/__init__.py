"""Broker adapters sharing pure FillCore execution semantics."""

from brokers.adapter import (
    AdapterOrderRequest,
    AdapterQuote,
    AdapterSymbolSpec,
    BrokerAdapter,
)
from brokers.mt5_adapter import MT5BridgeAdapter, MT5BridgeError
from brokers.paper import PaperBroker
from brokers.paper_brackets import evaluate_tick_brackets
from brokers.paper_state import (
    DEFAULT_PAPER_ACCOUNT_ID,
    PaperOrderRejectedError,
    instrument_to_spec,
)

__all__ = [
    "AdapterOrderRequest",
    "AdapterQuote",
    "AdapterSymbolSpec",
    "BrokerAdapter",
    "DEFAULT_PAPER_ACCOUNT_ID",
    "MT5BridgeAdapter",
    "MT5BridgeError",
    "PaperBroker",
    "PaperOrderRejectedError",
    "evaluate_tick_brackets",
    "instrument_to_spec",
]
