// Checks that the text the page shows carries no internal shorthand: file names, document section
// numbers, "Part 1", "KB", decision-log IDs, research-team names, assumption markers or process history.
// Run: node page/dashboard/test-wording.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyCorrections } from "./model.js";
import { scrubData, scrubText } from "./wording.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
const ovr = read("overrides.json");
const D = scrubData(applyCorrections(read("data.json"), ovr));
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failed++;
};

const BAD = /\bKB\b|reviewer|\bPart [12]\b|\.json\b|\.md\b|§|\bMI-\d|\((?:A|E|J)\)|\bgroup [A-Z]\b|\bpass \d\b|cost_ratio|\(0\d[ab]? |, 0\d[ab]? \d|see 0\d|re-pick|on this page/;
const shown = [];
for (const l of [...D.lines, ...(D.scenario_items ?? [])]) {
  for (const k of ["component", "display_label", "purpose", "added"]) if (l[k]) shown.push([`${l.id} ${k}`, l[k]]);
  for (const o of l.options ?? []) {
    for (const k of ["why", "model", "vendor", "price_note", "lead_time_rationale", "compliance_note", "corrected"]) if (o[k]) shown.push([`${l.id} ${k}`, o[k]]);
    for (const c of o.compliance ?? []) for (const k of ["requirement", "evidence"]) if (c[k]) shown.push([`${l.id} ${k}`, c[k]]);
  }
}
for (const r of ovr.pick_overrides ?? []) for (const t of [r.summary, r.reason, ...Object.values(r.reason_by_id ?? {})]) if (t) shown.push([`pick ${r.key}`, t]);
const hits = shown.filter(([, t]) => BAD.test(t));
check(`no internal shorthand in the ${shown.length} texts the page shows`, hits.length === 0, hits.slice(0, 3).map(([w, t]) => `${w}: ${t.slice(0, 80)}`).join(" | "));

// The rewrites keep the meaning and the grammar.
check("Part 1 at a sentence start", scrubText("Part 1 found a warm-up. Part 1's plate fits.") === "The line design found a warm-up. The line design's plate fits.");
check("Part 1 mid-sentence", scrubText("like Part 1 assumed") === "like the line design assumed");
check("document refs drop out", scrubText("prove it at FAT (rims vary, 05 1.1)") === "prove it at FAT (rims vary)" && scrubText("must recheck (05 1.9).") === "must recheck.");
check("decision-log refs drop out", scrubText("User decision (MI-01): stay on PROFINET.") === "Decision: stay on PROFINET." && scrubText("may be too few (MI-02).") === "may be too few.");
check("working notes are removed whole", scrubText("Shop price. pass 4 should apply cost_ratio instead.") === "Shop price.");
check("text without shorthand is unchanged", scrubText("Distributor price, cup only.") === "Distributor price, cup only.");

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
