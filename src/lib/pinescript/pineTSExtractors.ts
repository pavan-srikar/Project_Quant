import type { PineBox, PineLine, PineLabel, PinePolyline, PineTable, PineTableCell } from "./types.ts";

export function isPineColorVisible(col: unknown): col is string {
  if (typeof col !== "string" || !col) return false;
  const low = col.toLowerCase();
  if (low === "na" || low === "transparent" || low === "#00000000") return false;
  if (low.startsWith("#") && low.length === 9 && low.endsWith("00")) return false;
  return true;
}

export function extractPineDrawings(ctx: any): {
  boxes: PineBox[];
  lines: PineLine[];
  labels: PineLabel[];
  polylines: PinePolyline[];
} {
  const rawBoxes = [
    ...(ctx.plots.__boxes__?.data?.[0]?.value || []),
    ...(ctx.plots.__boxes_overlay__?.data?.[0]?.value || []),
  ];
  const boxes: PineBox[] = (Array.isArray(rawBoxes) ? rawBoxes : [])
    .filter((b: any) => !b._deleted && b.left !== null && b.right !== null && b.top !== null && b.bottom !== null && !isNaN(b.top) && !isNaN(b.bottom) && !isNaN(b.left) && !isNaN(b.right) && Number(b.left) !== Number(b.right))
    .map((b: any, idx: number) => {
      const bg = typeof b.bgcolor === "string" && b.bgcolor && !["na", "#00000000", "transparent"].includes(b.bgcolor) ? b.bgcolor : undefined;
      const customBorder = typeof b.border_color === "string" && b.border_color && !["na", "#00000000", "transparent"].includes(b.border_color) && isNaN(Number(b.border_color)) && b.border_color.toLowerCase() !== "#2962ff";
      const borderSty: "solid" | "dashed" | "dotted" = String(b.border_style || "").includes("dashed") ? "dashed" : String(b.border_style || "").includes("dotted") ? "dotted" : "solid";
      const txtCol = typeof b.text_color === "string" && b.text_color && !["na", "#00000000", "transparent"].includes(b.text_color) ? b.text_color : undefined;
      const txtStr = b.text !== undefined && b.text !== null ? String(b.text) : "";
      const halign = b.text_halign === "left" || b.text_halign === "right" ? b.text_halign : "center";
      const valign = b.text_valign === "top" || b.text_valign === "bottom" ? b.text_valign : "center";
      return {
        id: `bx_${b.id ?? idx}`,
        left: Number(b.left),
        top: Number(b.top),
        right: Number(b.right),
        bottom: Number(b.bottom),
        bgColor: bg,
        borderColor: customBorder ? b.border_color : undefined,
        borderWidth: customBorder ? (b.border_width !== undefined && !isNaN(Number(b.border_width)) ? Number(b.border_width) : 1) : 0,
        borderStyle: borderSty,
        text: txtStr || undefined,
        textColor: txtCol,
        textHalign: halign,
        textValign: valign,
        textSize: b.text_size || undefined,
        forceOverlay: Boolean(b.force_overlay),
      };
    })
    .filter((b) => b.bgColor || (b.borderColor && b.borderWidth) || b.text);

  const rawLines = [
    ...(ctx.plots.__lines__?.data?.[0]?.value || []),
    ...(ctx.plots.__lines_overlay__?.data?.[0]?.value || []),
  ];
  const lines: PineLine[] = (Array.isArray(rawLines) ? rawLines : [])
    .filter((l: any) => !l._deleted && l.color && !["na", "#00000000", "transparent"].includes(l.color) && !isNaN(l.x1) && !isNaN(l.y1) && !isNaN(l.x2) && !isNaN(l.y2))
    .map((l: any, idx: number) => ({
      id: `ln_${l.id ?? idx}`,
      x1: Number(l.x1),
      y1: Number(l.y1),
      x2: Number(l.x2),
      y2: Number(l.y2),
      color: l.color,
      width: Number(l.width) || 1,
      style: String(l.style).includes("dashed") ? "dashed" : String(l.style).includes("dotted") ? "dotted" : "solid",
      forceOverlay: Boolean(l.force_overlay),
    }));

  const rawLabels = [
    ...(ctx.plots.__labels__?.data?.[0]?.value || []),
    ...(ctx.plots.__labels_overlay__?.data?.[0]?.value || []),
  ];
  const labels: PineLabel[] = (Array.isArray(rawLabels) ? rawLabels : [])
    .filter((l: any) => !l._deleted && l.x !== null && l.x !== undefined && l.y !== null && l.y !== undefined && l.text !== undefined && String(l.text).trim() !== "" && !isNaN(Number(l.x)) && !isNaN(Number(l.y)))
    .map((l: any, idx: number) => {
      const hasBg = isPineColorVisible(l.color);
      const txtCol = isPineColorVisible(l.textcolor)
        ? l.textcolor : hasBg ? "#ffffff" : (isPineColorVisible(l.color) ? l.color : "#b2b5be");
      const sty = l.style === "style_label_down"
        ? "down"
        : l.style === "style_label_up"
          ? "up"
          : l.style === "style_label_left"
            ? "left"
            : l.style === "style_label_right"
              ? "right"
              : "center";
      return {
        id: `lbl_${l.id ?? idx}`,
        x: Number(l.x),
        y: Number(l.y),
        text: String(l.text || ""),
        color: txtCol,
        bgColor: hasBg ? l.color : undefined,
        style: sty,
        size: l.size || "normal",
        forceOverlay: Boolean(l.force_overlay),
      };
    });

  const rawPolys = ctx.plots.__polylines__?.data?.[0]?.value || [];
  const polylines: PinePolyline[] = (Array.isArray(rawPolys) ? rawPolys : [])
    .filter((poly: any) => !poly._deleted && Array.isArray(poly.points))
    .map((poly: any, idx: number) => ({
      id: `poly_${poly.id ?? idx}`,
      points: poly.points.map((pt: any) => ({ index: Number(pt.x ?? pt.index ?? 0), price: Number(pt.y ?? pt.price ?? 0) })),
      lineColor: typeof poly.line_color === "string" ? poly.line_color : undefined,
      fillColor: typeof poly.fill_color === "string" ? poly.fill_color : undefined,
      lineWidth: Number(poly.line_width) || 1.5,
    }));

  return { boxes, lines, labels, polylines };
}

export function extractPineTables(ctx: any): PineTable[] {
  const rawTables = ctx.plots?.__tables__?.data?.[0]?.value || [];
  return (Array.isArray(rawTables) ? rawTables : [])
    .filter((t: any) => !t._deleted && Array.isArray(t.cells) && t.cells.length > 0)
    .map((t: any, idx: number): PineTable | null => {
      const rows = Number(t.rows) || t.cells.length;
      const columns = Number(t.columns) || (t.cells[0]?.length ?? 0);
      const parsedCells: PineTableCell[][] = [];

      for (let r = 0; r < t.cells.length; r++) {
        const rowArr = t.cells[r] || [];
        const rowCells: PineTableCell[] = [];
        for (let c = 0; c < rowArr.length; c++) {
          const cell = rowArr[c] || {};
          const isMerged = Boolean(cell._merged);
          let colSpan = 1, rowSpan = 1;
          if (Array.isArray(t.merges)) {
            const m = t.merges.find((mg: any) => mg.startCol === c && mg.startRow === r);
            if (m) {
              colSpan = (m.endCol - m.startCol) + 1;
              rowSpan = (m.endRow - m.startRow) + 1;
            }
          }
          rowCells.push({
            text: String(cell.text ?? ""),
            textColor: cell.text_color || "#d1d4dc",
            bgColor: cell.bgcolor || undefined,
            halign: cell.text_halign || "left",
            valign: cell.text_valign || "center",
            size: cell.text_size || "small",
            tooltip: cell.tooltip || undefined,
            merged: isMerged,
            colSpan,
            rowSpan,
          });
        }
        parsedCells.push(rowCells);
      }

      const validCells = (row: any) => Array.isArray(row) && row.some((c: any) => c && !c._merged && String(c.text ?? "").trim() !== "");
      if (!parsedCells.some((_, rIdx) => validCells(t.cells[rIdx]))) return null;
      const tblBg = typeof t.bgcolor === "string" && t.bgcolor && t.bgcolor !== "na" ? t.bgcolor : "#1e293bD9";
      const frameCol = typeof t.frame_color === "string" && t.frame_color && t.frame_color !== "na" ? t.frame_color : undefined;
      const borderCol = typeof t.border_color === "string" && t.border_color && t.border_color !== "na" ? t.border_color : undefined;
      const frameW = t.frame_width !== undefined && !isNaN(Number(t.frame_width)) ? Number(t.frame_width) : 1;
      const borderW = t.border_width !== undefined && !isNaN(Number(t.border_width)) ? Number(t.border_width) : 1;

      return {
        id: `tbl_${t.id ?? idx}`,
        position: t.position || "top_right",
        columns,
        rows,
        bgColor: tblBg,
        frameColor: frameCol,
        frameWidth: frameW,
        borderColor: borderCol,
        borderWidth: borderW,
        cells: parsedCells,
        forceOverlay: Boolean(t.force_overlay),
      };
    })
    .filter((t): t is PineTable => t !== null);
}
