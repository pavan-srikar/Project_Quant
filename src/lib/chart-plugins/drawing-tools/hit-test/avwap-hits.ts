import { dist, distToSegment, type Pt } from "../geometry";
import type { Hit, ResolvedEntry } from "../types";
import { bodyHit, pointHit, type Tol } from "./common";

/** Hits the AVWAP anchor handle (drag = time only), curve, or ±σ band lines. */
export function hitAnchoredVwap(e: ResolvedEntry, p: Pt, tol: Tol): Hit | null {
  const av = e.avwap;
  if (!av || av.points.length === 0) return null;

  if (
    av.anchorX != null &&
    av.anchorY != null &&
    dist(p, { x: av.anchorX, y: av.anchorY }) <= tol.handle
  ) {
    return pointHit(e, "time", null);
  }

  for (let i = 0; i < av.points.length - 1; i++) {
    const a = av.points[i]!;
    const b = av.points[i + 1]!;
    if (a.x == null || a.y == null || b.x == null || b.y == null) continue;
    if (p.x < Math.min(a.x, b.x) - tol.line) continue;
    if (p.x > Math.max(a.x, b.x) + tol.line) continue;
    if (distToSegment(p, { x: a.x, y: a.y }, { x: b.x, y: b.y }) <= tol.line) {
      return bodyHit(e);
    }
    if (av.bandMult > 0) {
      if (
        a.yUpper != null &&
        b.yUpper != null &&
        distToSegment(p, { x: a.x, y: a.yUpper }, { x: b.x, y: b.yUpper }) <= tol.line
      ) {
        return bodyHit(e);
      }
      if (
        a.yLower != null &&
        b.yLower != null &&
        distToSegment(p, { x: a.x, y: a.yLower }, { x: b.x, y: b.yLower }) <= tol.line
      ) {
        return bodyHit(e);
      }
    }
  }
  return null;
}
