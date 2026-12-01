export interface RenderableBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  bgColor?: string;
  borderColor?: string;
  borderWidth?: number;
  borderStyle?: "solid" | "dashed" | "dotted";
  text?: string;
  textColor?: string;
  textHalign?: "left" | "center" | "right";
  textValign?: "top" | "center" | "bottom";
  textSize?: string;
}

export interface RenderableLabel {
  x: number;
  y: number;
  text: string;
  color?: string;
  bgColor?: string;
  style?: "up" | "down" | "left" | "right" | "center";
  size?: string;
}

export function drawPineBoxes(ctx: CanvasRenderingContext2D, boxes: RenderableBox[]): void {
  for (const b of boxes) {
    const x = Math.min(b.x1, b.x2);
    const y = Math.min(b.y1, b.y2);
    const w = Math.max(1, Math.abs(b.x2 - b.x1));
    const h = Math.max(1, Math.abs(b.y2 - b.y1));

    if (b.bgColor) {
      ctx.fillStyle = b.bgColor;
      ctx.fillRect(x, y, w, h);
    }
    if (b.borderColor && b.borderWidth) {
      ctx.strokeStyle = b.borderColor;
      ctx.lineWidth = b.borderWidth;
      ctx.setLineDash(
        b.borderStyle === "dashed" ? [4, 4] : b.borderStyle === "dotted" ? [2, 3] : [],
      );
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
    }
    if (b.text && w >= 12 && h >= 8) {
      const sz =
        b.textSize === "tiny" ? 8.5
        : b.textSize === "small" ? 9.5
        : b.textSize === "large" ? 12
        : b.textSize === "huge" ? 14
        : b.textSize === "auto" ? Math.min(11, Math.max(8, Math.floor(h * 0.65)))
        : 10;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2));
      ctx.clip();
      ctx.font = `600 ${sz}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif`;
      ctx.fillStyle = b.textColor || "#d1d4dc";
      ctx.textAlign = b.textHalign === "left" ? "left" : b.textHalign === "right" ? "right" : "center";
      ctx.textBaseline = b.textValign === "top" ? "top" : b.textValign === "bottom" ? "bottom" : "middle";
      const tx = b.textHalign === "left" ? x + 4 : b.textHalign === "right" ? x + w - 4 : x + w / 2;
      const ty = b.textValign === "top" ? y + 2 : b.textValign === "bottom" ? y + h - 2 : y + h / 2;
      ctx.fillText(b.text, tx, ty);
      ctx.restore();
    }
  }
}

export function drawPineLabels(ctx: CanvasRenderingContext2D, labels: RenderableLabel[]): void {
  if (labels.length === 0) return;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let curFont = "";

  for (const lbl of labels) {
    const sz =
      lbl.size === "tiny" ? 9
      : lbl.size === "small" ? 10
      : lbl.size === "large" ? 13
      : lbl.size === "huge" ? 16
      : 11;
    const targetFont = `600 ${sz}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif`;
    if (curFont !== targetFont) {
      ctx.font = targetFont;
      curFont = targetFont;
    }

    const textLines = String(lbl.text || "").split("\n");
    const lh = sz + 3;
    let maxChars = 0;
    for (const tl of textLines) if (tl.length > maxChars) maxChars = tl.length;
    const pw = Math.max(16, Math.round(maxChars * sz * 0.62) + 8);
    const ph = textLines.length * lh + 4;

    let px = lbl.x - pw / 2;
    let py = lbl.y - ph / 2;
    let textCenterX = lbl.x;

    if (lbl.style === "down") {
      py = lbl.y - ph - 4;
    } else if (lbl.style === "up") {
      py = lbl.y + 4;
    } else if (lbl.style === "left") {
      px = lbl.x + 5;
      textCenterX = px + pw / 2;
    } else if (lbl.style === "right") {
      px = lbl.x - pw - 5;
      textCenterX = px + pw / 2;
    }

    if (lbl.bgColor) {
      ctx.fillStyle = lbl.bgColor;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(px, py, pw, ph, 3);
      else ctx.fillRect(px, py, pw, ph);
      ctx.fill();

      ctx.beginPath();
      if (lbl.style === "down") {
        ctx.moveTo(lbl.x - 4, py + ph);
        ctx.lineTo(lbl.x + 4, py + ph);
        ctx.lineTo(lbl.x, py + ph + 4);
        ctx.fill();
      } else if (lbl.style === "up") {
        ctx.moveTo(lbl.x - 4, py);
        ctx.lineTo(lbl.x + 4, py);
        ctx.lineTo(lbl.x, py - 4);
        ctx.fill();
      } else if (lbl.style === "left") {
        ctx.moveTo(px, lbl.y - 4);
        ctx.lineTo(px, lbl.y + 4);
        ctx.lineTo(px - 4, lbl.y);
        ctx.fill();
      } else if (lbl.style === "right") {
        ctx.moveTo(px + pw, lbl.y - 4);
        ctx.lineTo(px + pw, lbl.y + 4);
        ctx.lineTo(px + pw + 4, lbl.y);
        ctx.fill();
      }
      ctx.fillStyle = lbl.color || "#ffffff";
    } else {
      ctx.fillStyle = lbl.color || "#b2b5be";
    }

    for (let li = 0; li < textLines.length; li++) {
      ctx.fillText(textLines[li]!, textCenterX, py + 2 + li * lh + lh / 2);
    }
  }
}
