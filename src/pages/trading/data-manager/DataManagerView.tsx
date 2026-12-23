import { Download } from "lucide-react";
import { DataInventoryTable } from "./DataInventoryTable.tsx";
import { DownloadBox } from "./DownloadBox.tsx";
import { UploadBox } from "./UploadBox.tsx";

interface DataManagerViewProps {
  defaultSymbol: string;
  onOpenInBacktester: (symbol: string) => void;
}

/** Full-screen Download Data workspace: Download box, Upload box, and searchable DB inventory. */
export function DataManagerView({ defaultSymbol, onOpenInBacktester }: DataManagerViewProps) {
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      data-testid="data-manager-view"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <div className="flex items-center gap-2">
          <Download className="h-4 w-4 text-primary" />
          <div>
            <div className="text-sm font-semibold text-foreground">Download Data</div>
            <div className="text-xs text-muted-foreground">
              Download market archives or upload CSV/Parquet files into the local UTC Parquet lake
            </div>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <DownloadBox defaultSymbol={defaultSymbol} />
          <UploadBox />
        </div>

        <DataInventoryTable onOpenInBacktester={onOpenInBacktester} />
      </div>
    </div>
  );
}
