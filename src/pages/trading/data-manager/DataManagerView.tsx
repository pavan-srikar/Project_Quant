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
      <div className="border-b border-border px-3 py-2 sm:px-5 lg:px-6">
        <div className="mx-auto flex w-full max-w-screen-2xl items-center gap-2">
          <Download className="h-4 w-4 text-primary" />
          <div>
            <div className="text-sm font-semibold text-foreground">Download Data</div>
            <div className="text-xs text-muted-foreground">
              Download market archives or upload CSV/Parquet files into the local UTC Parquet lake
            </div>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-3 py-4 sm:px-5 lg:px-6">
        <div className="mx-auto w-full max-w-screen-2xl space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <DownloadBox defaultSymbol={defaultSymbol} />
            <UploadBox />
          </div>

          <DataInventoryTable onOpenInBacktester={onOpenInBacktester} />
        </div>
      </div>
    </div>
  );
}
