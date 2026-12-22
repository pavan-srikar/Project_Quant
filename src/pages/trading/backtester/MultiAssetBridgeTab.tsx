import { useEffect, useState } from "react";
import { Building2, Globe, OctagonAlert, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  multiAssetApi,
  type Mt5SyncSymbolResponseDto,
  type SessionStatusDto,
} from "../../../services/api/multiAssetClient.ts";
import { toast } from "../../../services/toast.ts";

export function MultiAssetBridgeTab({ selectedSymbol }: { selectedSymbol: string }) {
  const [sessions, setSessions] = useState<SessionStatusDto | null>(null);
  const [eqSymbol, setEqSymbol] = useState("NVDA");
  const [feedMode, setFeedMode] = useState<"iex" | "sip_delayed" | "sip_paid">("iex");
  const [feedNote, setFeedNote] = useState<string>("");

  const [mt5Url, setMt5Url] = useState("http://127.0.0.1:9001");
  const [mt5Token, setMt5Token] = useState("");
  const [mt5CredId, setMt5CredId] = useState("");
  const [mt5Sym, setMt5Sym] = useState("EURUSD");
  const [mt5Lots, setMt5Lots] = useState("0.01");
  const [mt5Sync, setMt5Sync] = useState<Mt5SyncSymbolResponseDto | null>(null);

  const loadSessions = () => {
    void multiAssetApi.getSessions().then(setSessions).catch(() => {});
  };

  useEffect(() => {
    loadSessions();
  }, []);

  const handleCheckFeed = async () => {
    const feed = feedMode === "iex" ? "iex" : "sip";
    const paidSip = feedMode === "sip_paid";
    const allowDelayed = feedMode === "sip_delayed";
    try {
      const res = await multiAssetApi.checkAlpacaFeed(feed, paidSip, allowDelayed);
      setFeedNote(`${res.reason} — ${res.coverage_note}`);
      if (!res.permitted) toast.warning("Alpaca Feed Blocked", res.reason);
      else toast.success("Alpaca Policy Verified", res.reason);
    } catch (err) {
      toast.error("Feed Check Failed", err instanceof Error ? err.message : "Error");
    }
  };

  const handleIngestAlpaca = async () => {
    const feed = feedMode === "iex" ? "iex" : "sip";
    const paidSip = feedMode === "sip_paid";
    const allowDelayed = feedMode === "sip_delayed";
    try {
      const res = await multiAssetApi.ingestAlpaca({
        symbol: eqSymbol.trim().toUpperCase(),
        start: "2025-01-01T00:00:00Z",
        end: "2025-03-31T23:59:00Z",
        interval: "1d",
        feed,
        adjustment: "split",
        has_paid_sip: paidSip,
        allow_delayed_sip: allowDelayed,
      });
      toast.success("Alpaca Ingested", `${res.symbol} (${res.feed}): ${res.bars_written} bars`);
    } catch (err) {
      toast.error("Alpaca Ingest Failed", err instanceof Error ? err.message : "Error");
    }
  };

  const handleConnectMt5 = async () => {
    try {
      const res = await multiAssetApi.connectMt5({
        label: "Windows MT5 Bridge",
        base_url: mt5Url.trim(),
        token: mt5Token.trim(),
      });
      setMt5CredId(res.credential_id);
      toast.success("MT5 Connected", `Account #${res.account.login} (${res.account.currency})`);
    } catch (err) {
      toast.error("MT5 Connect Failed", err instanceof Error ? err.message : "Error");
    }
  };

  const handleSyncMt5 = async () => {
    if (!mt5CredId) return toast.warning("MT5 Required", "Connect MT5 Bridge first");
    try {
      const res = await multiAssetApi.syncMt5Symbol({
        credential_id: mt5CredId,
        symbol: mt5Sym.trim().toUpperCase(),
        interval: "1h",
        count: 500,
      });
      setMt5Sync(res);
      toast.success("MT5 Synced", `${res.symbol}: ${res.bars_written} bars, spread ${res.spread_points} pts`);
    } catch (err) {
      toast.error("MT5 Sync Failed", err instanceof Error ? err.message : "Error");
    }
  };

  const handleMt5Order = async (side: "BUY" | "SELL") => {
    if (!mt5CredId) return toast.warning("MT5 Required", "Connect MT5 Bridge first");
    try {
      const res = await multiAssetApi.placeMt5Order({
        credential_id: mt5CredId,
        symbol: mt5Sym.trim().toUpperCase(),
        side,
        quantity: Number(mt5Lots) || 0.01,
      });
      toast.success("MT5 Order Sent", `${side} ${res.symbol} ($${res.notional_usd.toFixed(0)})`);
    } catch (err) {
      toast.error("MT5 Order Blocked", err instanceof Error ? err.message : "Error");
    }
  };

  const handleMt5Kill = async () => {
    try {
      const res = await multiAssetApi.killAllMt5(mt5CredId ? { credential_id: mt5CredId } : {});
      toast.error("MT5 Kill-All Engaged", `Canceled ${res.canceled_orders}, Closed ${res.closed_positions}`);
    } catch (err) {
      toast.error("MT5 Kill Failed", err instanceof Error ? err.message : "Error");
    }
  };

  return (
    <div className="space-y-2.5 text-xs" data-testid="multi-asset-tab">
      <Card className="p-2.5 bg-card border-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold flex items-center gap-1">
            <Globe className="h-3.5 w-3.5" />
            Session Clocks (America/New_York & UTC)
          </span>
          {sessions &&
            (["equities", "forex", "crypto"] as const).map((m) => (
              <span key={m} className="font-mono text-[11px] px-2 py-0.5 rounded bg-secondary">
                {m.toUpperCase()}:{" "}
                <span className={sessions.markets[m].open ? "text-buy" : "text-muted-foreground"}>
                  {sessions.markets[m].open ? "OPEN" : "CLOSED"}
                </span>{" "}
                ({sessions.markets[m].annualization_days}d)
              </span>
            ))}
        </div>
        <Button size="sm" variant="ghost" onClick={loadSessions} className="h-6 px-2 text-[11px] gap-1">
          <RefreshCw className="h-3 w-3" />
          Refresh ({selectedSymbol})
        </Button>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <Card className="p-2.5 bg-card border-border space-y-2">
          <div className="font-semibold flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" />
            US Equities / ETFs (Alpaca IEX vs SIP)
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              value={eqSymbol}
              onChange={(e) => setEqSymbol(e.target.value)}
              placeholder="NVDA"
              className="w-20 font-mono uppercase"
            />
            <Select
              value={feedMode}
              onValueChange={(v) => setFeedMode(v as "iex" | "sip_delayed" | "sip_paid")}
            >
              <SelectTrigger className="h-7 px-2 rounded bg-secondary border border-border">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="iex">Live (IEX Free)</SelectItem>
                <SelectItem value="sip_delayed">Full History (SIP · 15m Delay)</SelectItem>
                <SelectItem value="sip_paid">SIP (Paid Subscription)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={handleCheckFeed} className="h-7 text-[11px]">
              Verify Feed Policy
            </Button>
            <Button size="sm" variant="default" onClick={handleIngestAlpaca} className="h-7 text-[11px]">
              Ingest Alpaca (Split-Adj)
            </Button>
          </div>
          {feedNote && <p className="text-[11px] text-muted-foreground leading-snug">{feedNote}</p>}
        </Card>

        <Card className="p-2.5 bg-card border-border space-y-2">
          <div className="font-semibold flex items-center justify-between">
            <span>Windows MT5 Bridge (Forex / CFDs)</span>
            <Button size="sm" variant="destructive" onClick={handleMt5Kill} className="h-6 px-2 text-[11px] gap-1">
              <OctagonAlert className="h-3 w-3" />
              MT5 Kill-All
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <Input
              value={mt5Url}
              onChange={(e) => setMt5Url(e.target.value)}
              placeholder="http://win-host:9001"
              className="font-mono text-[11px]"
            />
            <Input
              type="password"
              value={mt5Token}
              onChange={(e) => setMt5Token(e.target.value)}
              placeholder="Bearer token"
              className="font-mono text-[11px]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={handleConnectMt5} className="h-7 text-[11px]">
              Connect
            </Button>
            <Input
              value={mt5Sym}
              onChange={(e) => setMt5Sym(e.target.value)}
              placeholder="EURUSD"
              className="w-20 font-mono uppercase"
            />
            <Button size="sm" variant="secondary" onClick={handleSyncMt5} className="h-7 text-[11px]">
              Sync Native
            </Button>
            <Input
              value={mt5Lots}
              onChange={(e) => setMt5Lots(e.target.value)}
              className="w-14 font-mono"
            />
            <Button size="sm" variant="buy" onClick={() => void handleMt5Order("BUY")} className="h-7 text-[11px]">
              Buy Lot
            </Button>
            <Button size="sm" variant="sell" onClick={() => void handleMt5Order("SELL")} className="h-7 text-[11px]">
              Sell Lot
            </Button>
          </div>
          {mt5Sync && (
            <div className="text-[11px] font-mono text-muted-foreground">
              {mt5Sync.symbol} ({mt5Sync.asset_class}) · spread {mt5Sync.spread_points} pts · swap L/S{" "}
              {mt5Sync.swap_long}/{mt5Sync.swap_short}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
