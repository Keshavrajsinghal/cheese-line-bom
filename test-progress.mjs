// Checks for progress.js: line stages, BOM section roll-ups and the Order plan step-card counts.
// Run: node page/dashboard/test-progress.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyCorrections, compute, defaultSelection, isPart } from "./model.js";
import { buildOrderPlan, sentKey } from "./order.js";
import { lineStage, sectionProgress, STAGES, stepProgress } from "./progress.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
const ovr = read("overrides.json");
const D = applyCorrections(read("data.json"), ovr);
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failed++;
};

const res = compute(D, ovr, defaultSelection(D));
const plan = buildOrderPlan(res, ovr, () => ({ asks: [] }));
const row = (id) => res.rows.find((r) => r.id === id);
const dn = row("DN-01");
const cat = plan.buy.groups.flatMap((g) => g.lines.map((l) => l.row))[0];
const none = {};

// Stages
check("an RFQ line starts not sent", lineStage(dn, none) === STAGES.NOT_SENT);
check("sending the plan option's RFQ makes it RFQ sent", lineStage(dn, { sent: { [sentKey("DN-01", dn.optIndex)]: 0 } }) === STAGES.SENT);
const other = (dn.optIndex + 1) % dn.line.options.length;
check("a competing vendor's RFQ alone doesn't count as sent", lineStage(dn, { sent: { [sentKey("DN-01", other)]: 0 } }) === STAGES.NOT_SENT);
check("quotes back beat sent", lineStage(dn, { sent: { [sentKey("DN-01", dn.optIndex)]: 0 }, quotesBack: new Set(["DN-01"]) }) === STAGES.BACK);
check("an accepted quote means ordered", lineStage(dn, { quotesBack: new Set(["DN-01"]), acc: { "DN-01": 0 } }) === STAGES.ORDERED);
check("a catalog line starts not ordered", lineStage(cat, none) === STAGES.NOT_ORDERED, cat.id);
check("marking a catalog line ordered makes it ordered", lineStage(cat, { ordered: { [cat.id]: 0 } }) === STAGES.ORDERED);
check("a catalog line ignores RFQ marks", lineStage(cat, { sent: { [sentKey(cat.id, cat.optIndex)]: 0 } }) === STAGES.NOT_ORDERED);
check("a line not bought has no stage", lineStage({ ...dn, qty: 0 }, none) === null);

// Section roll-up
const section = (st) => res.rows.filter((r) => isPart(r) && r.station === dn.station);
const s0 = sectionProgress(section(), none);
check("a fresh section has not started", !s0.started && s0.sent === 0 && s0.ordered === 0);
check("sample quotes back alone don't start a section", !sectionProgress(section(), { quotesBack: new Set(["DN-01"]) }).started);
const bought = section().filter((r) => r.qty > 0);
check("counts only bought lines", s0.lines === bought.length && s0.rfq === bought.filter((r) => r.path === "rfq").length, `${s0.lines} lines, ${s0.rfq} RFQ`);
const s1 = sectionProgress(section(), { sent: { [sentKey("DN-01", dn.optIndex)]: 0 } });
check("sending one RFQ starts the section: 1 sent, 0 ordered", s1.started && s1.sent === 1 && s1.ordered === 0);
const s2 = sectionProgress(section(), { quotesBack: new Set(["DN-01"]), acc: { "DN-01": 0 } });
check("an accepted quote counts as sent and ordered", s2.sent === 1 && s2.ordered === 1);
const catRows = res.rows.filter((r) => isPart(r) && r.station === cat.station);
const s3 = sectionProgress(catRows, { ordered: { [cat.id]: 0 } });
check("a catalog mark starts its section: 1 ordered", s3.started && s3.ordered === 1, cat.station);

// Step cards
const p0 = stepProgress(plan, none);
check("step cards start empty", !p0.send.started && !p0.catalog.started && !p0.quoted.started);
check("step totals: RFQ vendors, catalog lines, quoted lines", p0.send.total === plan.rfq.groups.length && p0.catalog.total === plan.buy.lines && p0.quoted.total === plan.rfq.lines);
// A vendor with several lines (MGS: the grape feeder and the cheese lane); DN-01 is a one-line vendor since the BOM item review.
const mgs = plan.rfq.groups.find((g) => g.lines.some((l) => l.row.id === "GR-06"));
const mgsSent = Object.fromEntries(mgs.lines.map((l) => [sentKey(l.row.id, l.row.optIndex), 0]));
const half = stepProgress(plan, { sent: { [sentKey("GR-06", row("GR-06").optIndex)]: 0 } });
check("a vendor with only some lines sent is started but not counted", half.send.started && half.send.done === 0);
const p1 = stepProgress(plan, { sent: mgsSent, ordered: { [cat.id]: 0 }, quotesBack: new Set(["DN-01"]), acc: { "DN-01": 0 } });
check("a vendor counts once all its lines are sent", p1.send.done === 1);
check("one catalog line ordered", p1.catalog.started && p1.catalog.done === 1);
check("one quoted line ordered", p1.quoted.started && p1.quoted.done === 1);

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
