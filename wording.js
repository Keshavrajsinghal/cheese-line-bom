// Reader-facing wording: the research text in data.json carries working shorthand (document section
// numbers, "Part 1", "KB", assumption markers). scrubData() rewrites it once, as the page loads, so
// every view shows plain buyer language. The data file itself is not changed. No DOM.

/** Rewrites, applied in order. Each turns a piece of internal shorthand into plain words or removes it. */
const RULES = [
  // A dropped option's note written for an internal reviewer.
  [/Cheapest and the KB's lead, but it fails/g, "Cheapest, but it fails"],
  [/Listed only so the reviewer sees why the KB pick was dropped\./g, "Listed to show why it was dropped."],
  [/\bthe KB's\b/g, "the earlier research's"],
  [/\bthe KB\b/g, "the earlier research"],
  [/\breviewer\b/g, "reader"],
  // "Part 1" is the line-design stage of this work.
  [/\bPart 1 (model|second source)\b/g, "Line-design $1"],
  [/(^|[.;:!?]\s+)Part 1's\b/g, "$1The line design's"],
  [/\bPart 1's\b/g, "the line design's"],
  [/(^|[.;:!?]\s+)Part 1\b/g, "$1The line design"],
  [/\bPart 1\b/g, "the line design"],
  // Document and section references: "(05 1.4)", "(05 §2.1, 10 min/hr)", ", see 07-sourcing-machines".
  [/\s*\(0\d[ab]? §?\d[\d.]*\)/g, ""],
  [/\(0\d[ab]? §?\d[\d.]*, /g, "("],
  [/,?\s*see 0\d[ab]?-[a-z-]+/g, ""],
  [/\s*\bper MI-\d+\b/g, ""],
  [/\(([^()]*?),\s*0\d[ab]? §?\d[\d.]*\)/g, "($1)"],
  // Knowledge-base and decision-log references ("KB 11", "MI-02").
  [/not the 20-26 weeks KB \d+ warns of/g, "not the 20-26 weeks typical of custom builds"],
  [/\bKB \d+:\s*/g, ""],
  [/\s*\(KB \d+\)/g, ""],
  [/User decision \(MI-\d+\):\s*/g, "Decision: "],
  [/Follows MI-\d+:\s*/g, ""],
  [/\(not selected after MI-\d+\)/g, "(not selected)"],
  [/\s*\(MI-\d+\)/g, ""],
  // Working notes about how the research was run.
  [/[^.]*\bpass \d\b[^.]*\.\s*/g, ""],
  // Assumption markers and team shorthand ("group A" etc. were research teams).
  [/\s*\((?:A|E|J)\)/g, ""],
  [/a change to group [A-Z]'s line/g, "a change to the trays"],
  [/rating group [A-Z] found in the manual/g, "rating is in the manual"],
  [/\bgroup [A-Z]'s count\b/g, "the count"],
  [/\s*\(0\d[ab]?;\s*group [A-Z]\)/g, ""],
  [/\s*\(group [A-Z](?: robot)?\)/g, ""],
  [/,\s*group [A-Z]\)/g, ")"],
  // How an estimate was made belongs in the price basis, not in a model name.
  [/\s*\(AI estimate\)(?=\s*$)/g, ""],
];

export function scrubText(t) {
  if (typeof t !== "string" || !t) return t;
  let s = t;
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s.replace(/\s{2,}/g, " ").replace(/\s+([.,;:)])/g, "$1").trim();
}

const OPTION_FIELDS = ["why", "model", "vendor", "price_note", "lead_time_rationale", "compliance_note"];
const LINE_FIELDS = ["component", "display_label", "purpose"];

/** Clean the reader-facing text fields of the data, in place. Returns the data. */
export function scrubData(data) {
  const fix = (o, keys) => {
    for (const k of keys) if (typeof o[k] === "string") o[k] = scrubText(o[k]);
  };
  for (const line of [...data.lines, ...(data.scenario_items ?? [])]) {
    fix(line, LINE_FIELDS);
    for (const o of line.options ?? []) {
      fix(o, OPTION_FIELDS);
      for (const c of o.compliance ?? []) fix(c, ["requirement", "evidence"]);
    }
  }
  for (const sc of data.scenarios ?? []) for (const o of sc.options ?? []) fix(o, ["label", "compliance_note"]);
  return data;
}
