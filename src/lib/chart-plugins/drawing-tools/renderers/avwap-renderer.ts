import type { BitmapCoordinatesRenderingScope } from "fancy-canvas";
import type { ResolvedEntry } from "../types";
import { drawHandle, hexToRgba, showHandles, toBitmap } from "./canvas-utils";

/** Renders the Anchored VWAP curve, ±σ band fill/lines, and anchor marker. */
export function renderAvwap(
  scope: BitmapCoordinatesRenderingScope,
  e: ResolvedEntry,
): void {
  const av = e.avwap;
  if (!av || av.points.length === 0) return;

  const ctx = scope.context;
  const hpr = scope.horizontalPixelRatio;
  const vpr = scope.verticalPixelRatio;
  const color = e.d.color || "#42a5f5";
  const bandColor = av.bandColor || color;
  const lineWidth = Math.max(1, e.d.width ?? 2);

  const pts = av.points.map((p) => ({
    x: p.x == null ? null : p.x * hpr,
    y: p.y == null ? null : p.y * vpr,
    u: p.yUpper == null ? null : p.yUpper * vpr,
    l: p.yLower == null ? null : p.yLower * vpr,
  }));

  ctx.save();

  if (av.bandMult > 0) {
    // Fill between upper and lower bands on contiguous null-free runs.
    let i = 0;
    while (i < pts.length) {
      const a = pts[i]!;
      if (a.x == null || a.u == null || a.l == null) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < pts.length) {
        const p = pts[j]!;
        if (p.x == null || p.u == null || p.l == null) break;
        j++;
      }
      if (j - i >= 2) {
        ctx.beginPath();
        ctx.moveTo(pts[i]!.x!, pts[i]!.u!);
        for (let k = i + 1; k < j; k++) ctx.lineTo(pts[k]!.x!, pts[k]!.u!);
        for (let k = j - 1; k >= i; k--) ctx.lineTo(pts[k]!.x!, pts[k]!.l!);
        ctx.closePath();
        ctx.fillStyle = hexToRgba(bandColor, 0.08);
        ctx.fill();
      }
      i = j;
    }

    // Dashed upper / lower band lines.
    ctx.strokeStyle = hexToRgba(bandColor, 0.75);
    ctx.lineWidth = Math.max(1, lineWidth - 0.5) * hpr;
    ctx.setLineDash([5 * hpr, 4 * hpr]);
    for (const key of ["u", "l"] as const) {
      ctx.beginPath();
      let pen = false;
      for (const p of pts) {
        const y = key === "u" ? p.u : p.l;
        if (p.x == null || y == null) {
          pen = false;
          continue;
        }
        if (!pen) {
          ctx.moveTo(p.x, y);
          pen = true;
        } else {
          ctx.lineTo(p.x, y);
        }
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // Main VWAP curve.
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth * hpr;
  const style = e.d.lineStyle;
  ctx.setLineDash(
    style === "dashed"
      ? [6 * hpr, 6 * hpr]
      : style === "dotted"
        ? [2 * hpr, 3 * hpr]
        : [],
  );
  ctx.beginPath();
  let pen = false;
  for (const p of pts) {
    if (p.x == null || p.y == null) {
      pen = false;
      continue;
    }
    if (!pen) {
      ctx.moveTo(p.x, p.y);
      pen = true;
    } else {
      ctx.lineTo(p.x, p.y);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Anchor marker ring + dot.
  const first = pts[0];
  if (first && first.x != null && first.y != null) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5 * hpr;
    ctx.beginPath();
    ctx.arc(first.x, first.y, 4.5 * hpr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(first.x, first.y, 2 * hpr, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  if (showHandles(e) && av.anchorX != null && av.anchorY != null) {
    drawHandle(scope, toBitmap(scope, av.anchorX, av.anchorY), color);
  }
}
