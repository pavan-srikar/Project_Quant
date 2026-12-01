/**
 * Hoists complex function calls inside series history indexing [expr]
 * e.g. close[array.get(all_divs, x)] -> __h_idx_0 = array.get(all_divs, x); close[__h_idx_0]
 * Prevents PineTS ClosedWorldViolation scoping bug on nested call properties.
 */
export function hoistNestedSeriesIndices(pine: string): string {
  const lines = pine.split(/\r?\n/);
  const stmts: Array<{ raw?: string; indent: string; lines: string[]; skip?: boolean }> = [];
  let cur: { indent: string; lines: string[] } | null = null;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("//")) {
      if (cur) { stmts.push(cur); cur = null; }
      stmts.push({ skip: true, raw, indent: "", lines: [raw] });
      continue;
    }
    const indent = raw.match(/^(\s*)/)?.[1] ?? "";
    const prev = cur?.lines[cur.lines.length - 1]?.trim() ?? "";
    const isBlock = cur ? /^(for|if|while|switch)\b/.test(cur.lines[0]!.trim()) : false;
    const cont = cur && (/[,(?:=+\-*/]$/.test(prev) || (!isBlock && indent.length > cur.indent.length));
    if (cont && cur) cur.lines.push(raw);
    else { if (cur) stmts.push(cur); cur = { indent, lines: [raw] }; }
  }
  if (cur) stmts.push(cur);

  let hoistedCounter = 0;
  const out: string[] = [];
  const re = /(\b[a-zA-Z_]\w*\s*\[\s*)([a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)?\s*\([^[\]]+\))(\s*\])/g;

  for (const stmt of stmts) {
    if (stmt.skip) { out.push(stmt.raw!); continue; }
    const fullText = stmt.lines.join("\n");
    const calls = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(fullText)) !== null) if (m[2]) calls.add(m[2]);
    if (calls.size === 0) { out.push(...stmt.lines); continue; }

    let modified = fullText;
    const preamble: string[] = [];
    for (const callExpr of calls) {
      const varName = `__h_idx_${hoistedCounter++}`;
      preamble.push(`${stmt.indent}${varName} = ${callExpr}`);
      const escaped = callExpr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      modified = modified.replace(
        new RegExp(`(\\b[a-zA-Z_]\\w*\\s*\\[\\s*)${escaped}(\\s*\\])`, "g"),
        `$1${varName}$2`,
      );
    }
    out.push(...preamble, ...modified.split("\n"));
  }
  return out.join("\n");
}
