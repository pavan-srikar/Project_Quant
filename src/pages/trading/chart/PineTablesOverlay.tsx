import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import type { PineTable, PineTableCell } from "../../../lib/pinescript/types.ts";

export interface PineTablesOverlayProps {
  tables: PineTable[];
}

function getPositionClass(pos?: string): string {
  switch (pos) {
    case "top_left":
      return "top-9 left-16";
    case "bottom_left":
      return "bottom-8 left-16";
    case "bottom_right":
      return "bottom-8 right-16";
    case "top_center":
      return "top-9 left-1/2 -translate-x-1/2";
    case "bottom_center":
      return "bottom-8 left-1/2 -translate-x-1/2";
    case "middle_left":
      return "top-1/2 left-16 -translate-y-1/2";
    case "middle_right":
      return "top-1/2 right-16 -translate-y-1/2";
    case "middle_center":
      return "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2";
    case "top_right":
    default:
      return "top-9 right-16";
  }
}

function getFontSizeClass(size?: string): string {
  switch (size) {
    case "tiny":
      return "text-[10px] leading-tight";
    case "normal":
      return "text-[12px] leading-normal";
    case "large":
      return "text-[14px] leading-normal font-semibold";
    case "huge":
      return "text-[16px] leading-normal font-bold";
    case "small":
    default:
      return "text-[11px] leading-snug";
  }
}

export function PineTablesOverlay({ tables }: PineTablesOverlayProps) {
  if (!tables || tables.length === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {tables.map((tbl) => {
        const posClass = getPositionClass(tbl.position);
        const frameW = tbl.frameWidth ?? 1;
        const borderW = tbl.borderWidth ?? 1;
        const frameColor = tbl.frameColor || "rgba(209, 212, 220, 0.2)";
        const borderColor = tbl.borderColor || "rgba(209, 212, 220, 0.08)";
        const bgColor = tbl.bgColor || "rgba(30, 41, 59, 0.88)";

        return (
          <div
            key={tbl.id}
            className={`pointer-events-auto absolute ${posClass} select-none rounded-[4px] shadow-xl backdrop-blur-md transition-all`}
            style={{
              backgroundColor: bgColor,
              border: frameW > 0 ? `${frameW}px solid ${frameColor}` : "none",
            }}
          >
            <Table
              className="w-auto border-collapse text-left"
              style={{ borderSpacing: 0 }}
            >
              <TableBody>
                {tbl.cells.map((row, rIdx) => (
                  <TableRow key={`r_${rIdx}`} className="border-0 hover:bg-transparent">
                    {row.map((cell: PineTableCell, cIdx) => {
                      if (cell.merged) return null;
                      const isRuleRow =
                        Boolean(cell.colSpan && cell.colSpan > 1) &&
                        /^[━─\-_=]+$/.test(cell.text.trim());
                      if (isRuleRow) {
                        return (
                          <TableCell
                            key={`c_${rIdx}_${cIdx}`}
                            colSpan={cell.colSpan}
                            className="p-0"
                          >
                            <div
                              className="w-full"
                              style={{
                                height: "1px",
                                backgroundColor: cell.textColor || frameColor,
                                opacity: 0.75,
                              }}
                            />
                          </TableCell>
                        );
                      }

                      const sizeClass = getFontSizeClass(cell.size);
                      const textAlign =
                        cell.halign === "right"
                          ? "text-right"
                          : cell.halign === "center"
                            ? "text-center"
                            : "text-left";
                      const vAlign =
                        cell.valign === "top"
                          ? "align-top"
                          : cell.valign === "bottom"
                            ? "align-bottom"
                            : "align-middle";

                      return (
                        <TableCell
                          key={`c_${rIdx}_${cIdx}`}
                          colSpan={cell.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined}
                          rowSpan={cell.rowSpan && cell.rowSpan > 1 ? cell.rowSpan : undefined}
                          title={cell.tooltip}
                          className={`px-2 py-0.5 ${sizeClass} ${textAlign} ${vAlign} font-mono tracking-tight whitespace-nowrap`}
                          style={{
                            color: cell.textColor || "#d1d4dc",
                            backgroundColor: cell.bgColor || "transparent",
                            border: borderW > 0 ? `${borderW}px solid ${borderColor}` : "none",
                          }}
                        >
                          {cell.text}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        );
      })}
    </div>
  );
}
