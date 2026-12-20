export function ChartEmptyOverlay({
  candlesLoading,
  selectedSymbol,
}: {
  candlesLoading: boolean;
  selectedSymbol: string;
}) {
  return (
    <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 bg-background/20 backdrop-blur-[1px]">
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-background/90 border border-border/50 text-xs text-muted-foreground shadow-md">
        {candlesLoading ? (
          <>
            <div className="w-3.5 h-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            <span>Loading {selectedSymbol}...</span>
          </>
        ) : (
          <span>No candle data available for {selectedSymbol}</span>
        )}
      </div>
    </div>
  );
}
