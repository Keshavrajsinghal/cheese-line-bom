// Checks for quotes.js on the sample quotes. Run: node page/dashboard/test-quotes.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyCorrections, compute, defaultSelection, pickable } from "./model.js";
import { scoreQuotes, suggest } from "./quotes.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
const ovr = read("overrides.json");
const D = applyCorrections(read("data.json"), ovr);
const SQ = read("sample-quotes.json");
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failed++;
};

const sel = defaultSelection(D);
const base = compute(D, ovr, sel);
for (const item of SQ.items) {
  const line = D.lines.find((l) => l.id === item.line);
  check(`${item.line}: line exists and is quoted`, !!line && base.rows.find((r) => r.id === item.line)?.path === "rfq");
  check(`${item.line}: every quote points at a pickable option`, item.quotes.every((q) => pickable(line, q.option)));
  // Accepting a quote picks its option, so the PO's vendor is that option's vendor: it must be the quoting vendor's own.
  check(`${item.line}: every quote points at its own vendor's option`, item.quotes.every((q) => line.options[q.option].vendor.startsWith(q.vendor.split(" ")[0])), item.quotes.map((q) => `${q.vendor} -> ${line.options[q.option].vendor.slice(0, 24)}`).join("; "));
  check(
    `${item.line}: every quote answers every requirement`,
    item.quotes.every((q) => SQ.requirements.every((r) => q.answers[r.key])),
  );
  check(
    `${item.line}: required add-ons name a requirement answered "conditional"`,
    item.quotes.every((q) => (q.required_options ?? []).every((o) => q.answers[o.for]?.status === "conditional")),
  );
  check(
    `${item.line}: payment milestones add up to 100%`,
    item.quotes.every((q) => q.payment.reduce((s, p) => s + p.pct, 0) === 100),
  );
  const scores = scoreQuotes(D, ovr, sel, {}, item, SQ.requirements);
  for (const s of scores) {
    console.log(`     ${s.quote.vendor}: comparable $${Math.round(s.comparable.low)}-${Math.round(s.comparable.high)}, lead ${s.lead} wk, go-live ${s.goLive.low}-${s.goLive.high}, unmet ${s.unmet.length}`);
  }
  const [mgs, raque, qupaq] = scores;
  const sumUsd = (xs) => (xs ?? []).reduce((t, x) => t + x.usd, 0);
  const expected = (q) => sumUsd(q.items) + sumUsd(q.required_options) + sumUsd(q.excluded);
  check("MGS comparable = items + IP69K add-on + exclusions", mgs.comparable.low === expected(mgs.quote) && mgs.comparable.low === mgs.comparable.high, `$${mgs.comparable.low}`);
  check("Raque comparable = items (install included) + freight", raque.comparable.low === expected(raque.quote) && raque.isFirm);
  check("QUPAQ's budget figure makes its total a range", qupaq.comparable.high - qupaq.comparable.low === 4000 && !qupaq.isFirm);
  check("QUPAQ is not eligible: it fails IP69K, IP67 and the cold rating", !qupaq.eligible && ["ip69k", "ip67", "cold"].every((k) => qupaq.quote.answers[k].status === "no") && qupaq.unmet.length === 6, `${qupaq.unmet.length} unmet`);
  const row = base.rows.find((r) => r.id === item.line);
  check("one firm quote is over the budget's top end (so a counter makes sense)", scores.some((s) => s.eligible && s.comparable.high > row.ext.high), `budget ${row.ext.low}-${row.ext.high}`);
  // Go-live per quote: the plan rerun with the quote's lead + transit. Leads sit near the revised 6-10 wk.
  const g0 = base.schedule.goLive;
  for (const s of scores) {
    const d = structuredClone(D);
    const l = d.lines.find((x) => x.id === item.line);
    const w = { low: s.lead, high: s.lead };
    if (s.quote.option === 0) l.lead_used_weeks = w;
    l.options[s.quote.option].lead_time_weeks = w;
    const g = compute(d, ovr, sel, { [item.line]: s.quote.option }).schedule.goLive;
    check(`${s.quote.vendor}: go-live matches a rerun of the plan`, g.low === s.goLive.low && g.high === s.goLive.high, `${g.low}-${g.high}`);
  }
  check("suggested quote is MGS", suggest(scores) === 0);
  check("the suggested quote keeps the plan's slow-case go-live", mgs.goLive.high <= g0.high, `${mgs.goLive.low}-${mgs.goLive.high} vs plan ${g0.low}-${g0.high}`);
  check("Raque's slower delivery moves go-live later than MGS's", raque.goLive.high > mgs.goLive.high);
  check("no eligible quote -> -1", suggest(scores.map((s) => ({ ...s, eligible: false }))) === -1);
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
