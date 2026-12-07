// Coverage: which BOM lines build each box on the Part 1 diagram, which lines are needed but not drawn,
// and what the plant supplies. No DOM, so Node can run it (test-coverage.mjs).

export const OFF_DIAGRAM = "not on diagram";
export const GROUPS = ["Station equipment", "Shared with other boxes", "Trays and carts", "Spares"];

/** Short part name: a page-side override, the scenario replacement, or the component text up to its first ":" or ",". */
export function shortName(row, cfg) {
  if (cfg.short_names?.[row.id]) return cfg.short_names[row.id];
  if (row.replacedBy) return row.replacedBy.label;
  const c = row.line.component;
  if (c.includes(":")) return c.split(":")[0];
  const head = c.split(",")[0];
  return head.split(" ").length > 1 ? head : c;
}

/**
 * The two maps: "new" is the line after the redesign (15-line-redesign, Package B), "orig" the Part 1
 * diagram as first designed. They share the page fixes, short names and off-diagram groups.
 */
export const LAYOUTS = ["new", "orig"];
export const layoutCfg = (cfg, layout) => (layout === "orig" ? cfg : { ...cfg, ...cfg.redesign });

/** A line the redesign removed (quantity now 0) or added (no earlier version), from its `redesign` block in 08. */
export const removedByRedesign = (line) => !!line.redesign?.before && line.default_qty === 0;
export const addedByRedesign = (line) => !!line.redesign && line.redesign.before === null;
/**
 * A line in the original design that is no longer bought: removed by the line-by-line review (I1-02, I2-03, ...)
 * or by the redesign. Every non-optional line at quantity 0 was bought in the original BOM (08 pre-review);
 * optional lines (the I2-05 metal detector) were never bought by default.
 */
export const removedSinceOriginal = (line) => line.default_qty === 0 && !line.optional;

/**
 * Rows each map shows. The new map shows the line as it is now: it leaves out lines that aren't bought, unless
 * they are optional, and brings back any a design choice buys again (SC-07-A, the cheese delta). The original
 * map leaves out lines the redesign added.
 */
export function layoutRows(rows, layout) {
  if (layout === "orig") return rows.filter((r) => !addedByRedesign(r.line));
  return rows.filter((r) => r.qty > 0 || r.line.optional);
}

/** The diagram_box text for a row, after the page's fixes. */
export const boxText = (row, cfg) => cfg.box_fixes?.[row.id]?.box ?? row.line.diagram_box ?? "";

function groupOf(id, shared) {
  if (shared) return GROUPS[1];
  if (id.startsWith("RE-")) return GROUPS[2];
  if (id.startsWith("SP-")) return GROUPS[3];
  return GROUPS[0];
}

/**
 * rows: compute(...).rows (every line, bought or not, plus chosen scenario items).
 * Returns boxes with their lines, the off-diagram lines by group, the plant-supplied items, and any row
 * whose diagram_box matches nothing (should be empty).
 */
export function buildCoverage(rows, cfg, notInBom = []) {
  const byText = new Map();
  for (const b of cfg.boxes) for (const m of b.match) byText.set(m, b.key);
  const boxes = cfg.boxes.map((b) => ({ ...b, lines: [] }));
  const box = new Map(boxes.map((b) => [b.key, b]));
  const offRows = [];
  const unplaced = [];

  for (const row of rows) {
    const text = boxText(row, cfg);
    if (text === OFF_DIAGRAM) {
      offRows.push(row);
      continue;
    }
    const keys = [...new Set(text.split(";").map((s) => s.trim()).filter(Boolean).map((s) => byText.get(s)))];
    if (!keys.length || keys.some((k) => !k)) {
      unplaced.push(row);
      continue;
    }
    for (const k of keys) {
      const others = keys.filter((x) => x !== k);
      box.get(k).lines.push({
        row,
        name: shortName(row, cfg),
        purpose: row.line.purpose ?? cfg.box_fixes?.[row.id]?.purpose ?? "",
        group: groupOf(row.id, others.length > 0),
        others: others.map((x) => box.get(x).label),
        fix: cfg.box_fixes?.[row.id]?.note ?? "",
        fixTag: cfg.box_fixes?.[row.id]?.tag ?? "",
        added: row.line.added ?? "",
      });
    }
  }
  for (const b of boxes) b.lines.sort((a, c) => GROUPS.indexOf(a.group) - GROUPS.indexOf(c.group));

  const grouped = new Set();
  const off = cfg.off_groups.map((g) => ({
    title: g.title,
    lines: g.ids
      .map((id) => offRows.find((r) => r.id === id))
      .filter(Boolean)
      .map((row) => {
        grouped.add(row.id);
        return { row, name: shortName(row, cfg), purpose: row.line.purpose ?? "", optional: !!row.line.optional, bought: row.qty > 0 };
      }),
  }));
  const loose = offRows.filter((r) => !grouped.has(r.id));
  if (loose.length) off.push({ title: "Other", lines: loose.map((row) => ({ row, name: shortName(row, cfg), purpose: row.line.purpose ?? "", optional: !!row.line.optional, bought: row.qty > 0 })) });

  const onBox = new Set(boxes.flatMap((b) => b.lines.map((l) => l.row.id)));
  return {
    boxes,
    inputs: cfg.inputs,
    columns: cfg.columns,
    off: off.filter((g) => g.lines.length),
    plant: notInBom,
    unplaced,
    stats: {
      boxes: boxes.length,
      covered: boxes.filter((b) => b.lines.some((l) => l.row.qty > 0)).length,
      onBox: onBox.size,
      offDiagram: offRows.length,
      plant: notInBom.length,
    },
  };
}

/** The row IDs on one box, in display order. */
export const boxIds = (cov, key) => cov.boxes.find((b) => b.key === key)?.lines.map((l) => l.row.id) ?? [];
