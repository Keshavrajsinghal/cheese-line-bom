// Checks for order.js: every bought part lands in exactly one group, group totals add up to the
// parts total, services stay out (they go in the integrator RFQ), and order-by weeks are sane. Run: node page/dashboard/test-order.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyCorrections, compute, defaultSelection, isPart } from "./model.js";
import { buildOrderPlan, integrationDraft, linkedIds, packetRows, rfqDraft, sentKey, sentStatus, servicesGroup, swapConfirm, vendorName } from "./order.js";

const here = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(here, "data.json"), "utf8"));
const ovr = JSON.parse(readFileSync(join(here, "overrides.json"), "utf8"));
const D = applyCorrections(data, ovr);
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failed++;
};

// The default selection, plus each non-default option on its own.
const selections = [defaultSelection(D)];
for (const s of D.scenarios) for (const o of s.options) if (o.id !== s.default) selections.push({ ...defaultSelection(D), [s.id]: o.id });

for (const sel of selections) {
  const res = compute(D, ovr, sel);
  const plan = buildOrderPlan(res, ovr);
  const label = Object.values(sel).filter((id, i) => id !== D.scenarios[i].default).join("+") || "default";
  const ids = [...plan.rfq.groups, ...plan.buy.groups].flatMap((g) => g.lines.map((l) => l.row.id));
  const bought = res.rows.filter((x) => x.qty > 0 && isPart(x)).map((x) => x.id);
  check(`${label}: each bought part once`, ids.length === bought.length && new Set(ids).size === ids.length && bought.every((id) => ids.includes(id)), `${ids.length} of ${bought.length}`);
  const total = { low: plan.rfq.total.low + plan.buy.total.low, high: plan.rfq.total.high + plan.buy.total.high };
  check(`${label}: groups add up to the parts total`, Math.abs(total.low - res.totals.parts.low) < 1 && Math.abs(total.high - res.totals.parts.high) < 1);
  check(`${label}: no services line in the order plan`, !ids.some((id) => id.startsWith("SV-")));
  const lines = [...plan.rfq.groups, ...plan.buy.groups].flatMap((g) => g.lines);
  check(`${label}: every line has an order-by week >= 0`, lines.every((l) => Number.isFinite(l.orderBy) && l.orderBy >= 0));
}

const res = compute(D, ovr, defaultSelection(D));
const plan = buildOrderPlan(res, ovr);
console.log(`     default: ${plan.rfq.groups.length} RFQ vendors / ${plan.rfq.lines} lines, ${plan.buy.groups.length} sellers / ${plan.buy.lines} lines`);
// With services out there are no week-0 contracts: the packets holding the lines that set the fast-case
// last delivery (several tie, so take them all from the schedule) come first, ordered at the end of the
// quote round with no spare time.
console.log(`     RFQ order: ${plan.rfq.groups.slice(0, 5).map((g) => `${g.name} (wk ${g.orderBy})`).join(", ")}`);
const q0 = D.critical_path.assumptions.rfq_weeks[0];
const setters = res.schedule.low.tied.filter((x) => x.row.path === "rfq").map((x) => x.id);
const setterLines = plan.rfq.groups.flatMap((g) => g.lines).filter((l) => setters.includes(l.row.id));
check("fast-case setters are ordered at the end of the quote round (no spare time)", setterLines.length === setters.length && setterLines.every((l) => l.orderBy === q0), setters.join(" "));
check("the first RFQ packet holds a fast-case setter", plan.rfq.groups[0].lines.some((l) => setters.includes(l.row.id)) && plan.rfq.groups[0].orderBy === q0, plan.rfq.groups[0].name);
check("custom-built parts go to custom fabrication, not an integrator", ["OF-01", "CR-01", "I1-02", "I2-02"].every((id) => vendorName(res.rows.find((x) => x.id === id).option.vendor, ovr.order_vendors.rules) === "Custom fabrication (integrator or machine shop)") && !plan.rfq.groups.some((g) => g.name === "Integrator"));
// Names not covered by a rule fall back to the vendor text; they must still be clean (no brackets, "+" or "via").
const messy = [...plan.rfq.groups, ...plan.buy.groups].filter((g) => !(ovr.order_vendors.rules ?? []).some(([, n]) => n === g.name) && /[(+]| via /i.test(g.name));
check("every group name is clean", messy.length === 0, messy.map((g) => g.name).join(", "));
check("shared robot lines are grouped under a clear label", plan.rfq.groups.some((g) => g.name === "Robot vendors (KUKA and Yaskawa)") && !plan.rfq.groups.some((g) => /split per robot/.test(g.name)));
check("vendorName fallback", vendorName("Acme Corp (Ohio) + others", []) === "Acme Corp");

// Per-line RFQ status and an RFQ for some of a vendor's lines.
const asked = buildOrderPlan(res, ovr, (row) => ({ asks: (row.option.compliance ?? []).filter((c) => c.status === "vendor_must_confirm").map((c) => c.requirement) }));
const mgs = asked.rfq.groups.find((g) => g.lines.some((l) => l.row.id === "DN-01"));
const s0 = sentStatus(mgs, {});
const s1 = sentStatus(mgs, { [sentKey("DN-01", 0)]: 0 });
const s2 = sentStatus(mgs, Object.fromEntries(mgs.lines.map((l) => [sentKey(l.row.id, l.row.optIndex), 0])));
check("sent status: none, some, all", s0.none && !s0.all && s1.sent === 1 && !s1.all && s1.total === mgs.lines.length && s2.all, `${mgs.name}: ${s1.sent} of ${s1.total}`);
check("lines of other vendors don't count as sent", sentStatus(mgs, { [sentKey("LC-01", 0)]: 0 }).none);
const pairs = ovr.pick_links?.pairs ?? [];
const yas = asked.rfq.groups.find((g) => g.lines.some((l) => l.row.id === "AP-01"));
check("requesting a robot also ticks its software line", linkedIds("AP-01", yas, pairs).join() === "AP-01,AP-02");
check("a line with no link is ticked on its own", linkedIds("DN-01", mgs, pairs).join() === "DN-01");
const one = rfqDraft(mgs, ["DN-01"], { quoteWeeks: 4 });
const all = rfqDraft(mgs, mgs.lines.map((l) => l.row.id), { quoteWeeks: 4 });
const nameOf = (id) => mgs.lines.find((l) => l.row.id === id).row.line.component;
check("one-line RFQ: subject says 1 item and lists only that line", /: 1 item for/.test(one.subject) && one.body.includes(`1. ${nameOf("DN-01")}`) && !/^2\. /m.test(one.body));
check("one-line RFQ asks only about that line", one.asks.length > 0 && one.asks.every((x) => x.id === "DN-01"));
check("full RFQ lists every line", all.subject.includes(`${mgs.lines.length} items`) && mgs.lines.every((l) => all.body.includes(l.row.line.component)));
const off = new Set([one.asks[0].key]);
check("an unticked ask leaves the body", !rfqDraft(mgs, ["DN-01"], { off }).body.includes(one.asks[0].text) && one.body.includes(one.asks[0].text));
// The email never shows our line IDs: items are numbered, each with its own "please confirm" line.
const ids = mgs.lines.map((l) => l.row.id);
const two = rfqDraft(mgs, ids.slice(1), { quoteWeeks: 4 });
check("no BOM line IDs anywhere in the email", ![one, two, all].some((d) => mgs.lines.some((l) => d.body.includes(l.row.id) || d.subject.includes(l.row.id))));
check("items are numbered 1..n for the ticked lines only", /^1\. /m.test(two.body) && /^2\. /m.test(two.body) && !/^3\. /m.test(two.body));
const confirmCount = (d) => (d.body.match(/Please confirm in writing for this item:/g) ?? []).length;
check("asks sit under their own item, only for ticked lines", confirmCount(two) === mgs.lines.slice(1).filter((l) => l.asks.length).length && two.asks.every((x) => ids.slice(1).includes(x.id)));
const edited = one.body.replace("Hello MGS Machine,", "Hi team,");
const swapped = swapConfirm(edited, rfqDraft(mgs, ["DN-01"], { off }).confirm);
check("unticking an ask keeps the buyer's edits and swaps only that item's confirm line", swapped.startsWith("Hi team,") && !swapped.includes(one.asks[0].text) && swapped.includes(one.asks[1]?.text ?? ""));
const pk = packetRows(mgs, ["DN-01"]);
check("packet CSV: our_ref column, ticked lines only, no budget", pk[0].includes("our_ref") && pk.length === 2 && pk[1][1] === "DN-01" && !pk[0].some((h) => /usd|price|budget/.test(h)));

// Integrator RFQ: every services line in one group, one turnkey email with the schedule, no line IDs.
const sg = servicesGroup(res, (row) => ({ asks: [] }));
const svIds = res.rows.filter((x) => x.qty > 0 && !isPart(x)).map((x) => x.id);
check("services group holds every services line", sg.lines.map((l) => l.row.id).join() === svIds.join() && svIds.length === 6, svIds.join(" "));
check("services group total = services total", Math.abs(sg.total.low - res.totals.services.low) < 1 && Math.abs(sg.total.high - res.totals.services.high) < 1);
const idraft = integrationDraft(sg, { quoteWeeks: 2, partsBy: "9-12", phases: ["assembly and debug 4-8 weeks", "go-live by week 21-36"] });
check("integrator RFQ: placeholder greeting, turnkey, schedule, no line IDs", idraft.body.startsWith("Hello [integrator name],") && /turnkey/.test(idraft.subject) && idraft.body.includes("parts delivered to your shop by week 9-12, assembly and debug 4-8 weeks, go-live by week 21-36") && !svIds.some((id) => idraft.body.includes(id)));
check("integrator RFQ: one numbered item per services line, scope not model, no qty", /^6\. /m.test(idraft.body) && !/^7\. /m.test(idraft.body) && /Scope: /.test(idraft.body) && !/Model: /.test(idraft.body) && !/, qty \d/.test(idraft.body));
check("quote time reads '1 week', not '1 weeks'", rfqDraft(mgs, ["DN-01"], { quoteWeeks: 1 }).body.includes("within 1 week.") && idraft.body.includes("within 2 weeks."));

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
