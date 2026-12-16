import { useEffect, useState } from "react";
import { AlertOctagon, Clock, Database, RefreshCw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  liveApi,
  type BrokerCredentialDto,
  type FuturesStatusDto,
  type LiveOrderDto,
  type RiskGuardConfigDto,
} from "../../../services/api/liveClient.ts";
import { toast } from "../../../services/toast.ts";

interface LiveRiskOpsTabProps {
  selectedSymbol: string;
}

export function LiveRiskOpsTab({ selectedSymbol }: LiveRiskOpsTabProps) {
  const [risk, setRisk] = useState<RiskGuardConfigDto | null>(null);
  const [maxOrder, setMaxOrder] = useState("10000");
  const [maxPos, setMaxPos] = useState("25000");
  const [ddPct, setDdPct] = useState("5.0");
  const [whitelist, setWhitelist] = useState("");
  const [creds, setCreds] = useState<BrokerCredentialDto[]>([]);
  const [orders, setOrders] = useState<LiveOrderDto[]>([]);
  const [futuresStatus, setFuturesStatus] = useState<FuturesStatusDto | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAll = async () => {
    try {
      const [r, c, o, f] = await Promise.all([
        liveApi.getRiskConfig(),
        liveApi.listCredentials(),
        liveApi.listLiveOrders(),
        liveApi.getFuturesStatus(selectedSymbol),
      ]);
      setRisk(r);
      setMaxOrder(String(r.max_order_notional));
      setMaxPos(String(r.max_position_notional));
      setDdPct(String(r.daily_drawdown_limit_pct));
      setWhitelist(r.symbol_whitelist.join(", "));
      setCreds(c);
      setOrders(o);
      setFuturesStatus(f);
    } catch {
      /* backend offline */
    }
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSymbol]);

  const handleSaveRisk = async (killActive = risk?.kill_switch_active ?? false) => {
    setBusy(true);
    try {
      const updated = await liveApi.updateRiskConfig({
        account_id: risk?.account_id ?? "00000000-0000-0000-0000-000000000001",
        max_order_notional: Number(maxOrder) || 10000,
        max_position_notional: Number(maxPos) || 25000,
        daily_drawdown_limit_pct: Number(ddPct) || 5,
        symbol_whitelist: whitelist
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
        kill_switch_active: killActive,
      });
      setRisk(updated);
      toast.success("Risk Guard", "Saved limits (built-in strategies enforced in live mode)");
    } catch (e) {
      toast.error("Risk Save Failed", e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const handleKillAll = async () => {
    setBusy(true);
    try {
      const syms = Array.from(
        new Set([
          selectedSymbol,
          ...orders.map((o) => o.venue_symbol),
          ...(risk?.symbol_whitelist ?? []),
        ].filter(Boolean)),
      );
      const res = await liveApi.killAll({
        credential_id: creds[0]?.id,
        symbols: syms,
        testnet: true,
      });
      toast.warning(
        "Kill-All Engaged",
        `Kill switch active (${res.local_records_canceled} orders halted)`,
      );
      await loadAll();
    } catch (e) {
      toast.error("Kill-All Failed", e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const handleClockCheck = async () => {
    try {
      const res = await liveApi.clockCheck("binance_spot", true);
      toast.success("Clock Synced", `Drift ${res.drift_ms}ms vs Binance Testnet`);
    } catch (e) {
      toast.error("Clock Check Failed", e instanceof Error ? e.message : "Error");
    }
  };

  const handleIngestFutures = async () => {
    setBusy(true);
    try {
      const res = await liveApi.ingestFutures(selectedSymbol, "1h");
      toast.success(
        "Futures Data Ready",
        `${res.venue_symbol}: ${res.funding_rows} funding rows, ${res.mark_rows} mark bars, ${res.bracket_tiers} tiers`,
      );
      await loadAll();
    } catch (e) {
      toast.error("Futures Ingest Failed", e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5 text-xs">
      <Card className="p-2.5 flex flex-wrap items-end gap-2 bg-card border-border">
        <div className="space-y-1">
          <label className="text-[10px] uppercase text-muted-foreground block">Max Order $</label>
          <input
            type="number"
            value={maxOrder}
            onChange={(e) => setMaxOrder(e.target.value)}
            className="h-7 w-24 px-2 rounded bg-secondary border border-border font-mono text-xs"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[10px] uppercase text-muted-foreground block">Max Pos $</label>
          <input
            type="number"
            value={maxPos}
            onChange={(e) => setMaxPos(e.target.value)}
            className="h-7 w-24 px-2 rounded bg-secondary border border-border font-mono text-xs"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[10px] uppercase text-muted-foreground block">Daily DD %</label>
          <input
            type="number"
            value={ddPct}
            onChange={(e) => setDdPct(e.target.value)}
            className="h-7 w-16 px-2 rounded bg-secondary border border-border font-mono text-xs"
          />
        </div>
        <div className="space-y-1 flex-1 min-w-[140px]">
          <label className="text-[10px] uppercase text-muted-foreground block">
            Symbol Whitelist (empty = all)
          </label>
          <input
            value={whitelist}
            onChange={(e) => setWhitelist(e.target.value)}
            placeholder="BTCUSDT, ETHUSDT"
            className="h-7 w-full px-2 rounded bg-secondary border border-border font-mono text-xs"
          />
        </div>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => handleSaveRisk()} className="h-7">
          Save Risk
        </Button>
        {risk?.kill_switch_active ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => handleSaveRisk(false)} className="h-7">
            Reset Kill Switch
          </Button>
        ) : (
          <Button size="sm" variant="destructive" disabled={busy} onClick={handleKillAll} className="h-7 gap-1">
            <AlertOctagon className="h-3 w-3" />
            Kill-All Stop
          </Button>
        )}
      </Card>

      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-secondary text-muted-foreground">
          <ShieldAlert className="h-3 w-3 text-[#f0b90b]" />
          Live Lock: Built-in scripts only
        </span>
        <span className="px-2 py-1 rounded bg-secondary font-mono">
          {futuresStatus?.ready
            ? `${futuresStatus.symbol} Futures Data Ready`
            : `${futuresStatus?.symbol ?? selectedSymbol} Futures Data Missing`}
        </span>
        <Button size="sm" variant="outline" disabled={busy} onClick={handleIngestFutures} className="h-6 px-2 text-[11px] gap-1">
          <Database className="h-3 w-3" />
          Ingest USDⓈ-M Funding/Mark
        </Button>
        <Button size="sm" variant="outline" onClick={handleClockCheck} className="h-6 px-2 text-[11px] gap-1">
          <Clock className="h-3 w-3" />
          Clock Sync
        </Button>
        {creds[0] && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void liveApi.reconcileOrders(creds[0]!.id, true).then(() => loadAll())}
            className="h-6 px-2 text-[11px] gap-1"
          >
            <RefreshCw className="h-3 w-3" />
            Reconcile ({orders.filter((o) => o.state === "unknown").length} unknown)
          </Button>
        )}
      </div>
    </div>
  );
}
