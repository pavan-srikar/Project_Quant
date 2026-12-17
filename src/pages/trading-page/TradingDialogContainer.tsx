import { SymbolSearchModal } from "../../components/SymbolSearchModal.tsx";
import {
  OrderConfirmDialog,
  OrderModifyDialog,
  PositionModifyDialog,
} from "../../components/TradingDialogs.tsx";
import type { Order, Position, Symbol } from "../../services/schemas.ts";
import { useTradingStore } from "../../services/store.tsx";
import type { ConfirmOrderState } from "./types.ts";

export interface TradingDialogContainerProps {
  isSymbolSearchOpen: boolean;
  onCloseSymbolSearch: () => void;
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  symbolSearchInitialQuery: string;
  symbolSearchMode: "switch" | "add_to_watchlist";
  modifyingPosition: Position | null;
  onCloseModifyingPosition: () => void;
  modifyingOrder: Order | null;
  onCloseModifyingOrder: () => void;
  confirmOrder: ConfirmOrderState;
  onConfirmOrder: () => void;
  onCancelConfirmOrder: () => void;
  confirmLoading: boolean;
  symbolInfo?: Symbol;
  isFeedConnected: boolean;
}

export function TradingDialogContainer({
  isSymbolSearchOpen,
  onCloseSymbolSearch,
  selectedSymbol,
  onSelectSymbol,
  symbolSearchInitialQuery,
  symbolSearchMode,
  modifyingPosition,
  onCloseModifyingPosition,
  modifyingOrder,
  onCloseModifyingOrder,
  confirmOrder,
  onConfirmOrder,
  onCancelConfirmOrder,
  confirmLoading,
  symbolInfo,
  isFeedConnected,
}: TradingDialogContainerProps) {
  const posSymbol = modifyingPosition?.symbolName;
  const ordSymbol = modifyingOrder?.symbolName;
  const confSymbol = confirmOrder?.symbol;
  const posTick = useTradingStore((s) => (posSymbol ? s.ticks[posSymbol] : undefined));
  const ordTick = useTradingStore((s) => (ordSymbol ? s.ticks[ordSymbol] : undefined));
  const confTick = useTradingStore((s) => (confSymbol ? s.ticks[confSymbol] : undefined));

  return (
    <>
      <SymbolSearchModal
        isOpen={isSymbolSearchOpen}
        onClose={onCloseSymbolSearch}
        selectedSymbol={selectedSymbol}
        onSelectSymbol={onSelectSymbol}
        initialQuery={symbolSearchInitialQuery}
        mode={symbolSearchMode}
      />
      <PositionModifyDialog
        position={modifyingPosition}
        onClose={onCloseModifyingPosition}
        onSaved={onCloseModifyingPosition}
        tick={posTick}
        isFeedConnected={isFeedConnected}
      />
      <OrderModifyDialog
        order={modifyingOrder}
        onClose={onCloseModifyingOrder}
        onSaved={onCloseModifyingOrder}
        tick={ordTick}
      />
      <OrderConfirmDialog
        isOpen={!!confirmOrder}
        order={confirmOrder}
        onConfirm={onConfirmOrder}
        onCancel={onCancelConfirmOrder}
        tick={confTick}
        symbolInfo={symbolInfo}
        loading={confirmLoading}
      />
    </>
  );
}
