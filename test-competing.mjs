// Checks for competing quotes (order.js): sent status per line and option, old URL keys, an
// alternative vendor's email built from its own option, and the "Also ask" defaults.
// Run: node page/dashboard/test-competing.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyCorrections, compute, defaultSelection } from "./model.js";
import { altGroups, altOptions, buildOrderPlan, failText, parseSent, rfqDraft, sentKey, sentOptions, sentStatus } from "./order.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
const ovr = read("overrides.json");
const D = applyCorrections(read("data.json"), ovr);
const RULES = ovr.food_rules.rules.map((r) => ({ ...r, re: new RegExp(r.pattern, "i") }));
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failed++;
};

const res = compute(D, ovr, defaultSelection(D));
// Asks as the page builds them: requirements the vendor must confirm in writing.
const asks = (row) => ({ asks: (row.option.compliance ?? []).filter((c) => c.status === "vendor_must_confirm").map((c) => c.requirement) });
const plan = buildOrderPlan(res, ovr, asks);
const row = (id) => res.rows.find((r) => r.id === id);
const mgs = plan.rfq.groups.find((g) => g.lines.some((l) => l.row.id === "DN-01"));

// ---- sent key per line and option ----
const optionsOf = (id) => (D.lines.find((l) => l.id === id) ?? D.scenario_items.find((x) => x.id === id))?.options.length ?? 0;
const planIndex = (id) => row(id)?.optIndex ?? 0;
const parsed = parseSent("DN-01:0,DN-01:1,GR-01,XX-99:0,DN-01:9,DN-01", optionsOf, planIndex);
check("new keys load per option", parsed["DN-01:0"] === 0 && parsed["DN-01:1"] === 0);
check("an old key (no option) loads as the plan's own option", parsed[sentKey("GR-01", row("GR-01").optIndex)] === 0 && row("GR-01").optIndex === 1, Object.keys(parsed).join());
check("unknown lines and out-of-range options are dropped", !Object.keys(parsed).some((k) => k.startsWith("XX-99") || k === "DN-01:9"));
check("sentOptions lists every vendor asked for a line", sentOptions("DN-01", parsed).sort().join() === "0,1");

// ---- the Order plan count ignores alternative options ----
const onlyAlts = { [sentKey("DN-01", 1)]: 0, [sentKey("DN-01", 2)]: 0 };
const st0 = sentStatus(mgs, onlyAlts);
check("quotes from other vendors don't count as the plan vendor's lines sent", st0.none && st0.competing === 2, `${st0.sent} sent, ${st0.competing} competing`);
const st1 = sentStatus(mgs, { ...onlyAlts, [sentKey("DN-01", 0)]: 0 });
// DN-01's plan vendor has only this line since the BOM item review, so sending it completes the vendor.
check("the plan vendor's own line counts once, competing quotes apart", st1.sent === 1 && st1.competing === 2 && st1.all === (mgs.lines.length === 1));

// ---- an alternative vendor's email, from its own option ----
const dn = row("DN-01");
const [raque] = altGroups([sentKey("DN-01", 1)], res.rows, ovr, asks);
const rq = dn.line.options[1];
const d = rfqDraft(raque, raque.lines.map((l) => l.row.id), { quoteWeeks: 4 });
check("the alternative's group is that vendor, with that option", raque.name !== mgs.name && raque.lines.length === 1 && raque.lines[0].row.option === rq, raque.name);
check("its email names the alternative's model, not the plan's", d.body.includes(`Model: ${rq.model}`) && !d.body.includes(dn.option.model));
const rqAsks = (rq.compliance ?? []).filter((c) => c.status === "vendor_must_confirm").map((c) => c.requirement);
check("its asks are the alternative's own open requirements", d.asks.map((x) => x.text).join("|") === rqAsks.join("|") && rqAsks.every((t) => d.body.includes(t)), `${rqAsks.length} asks`);
check("no BOM line IDs in the alternative's email", !res.rows.some((r) => d.body.includes(r.id) || d.subject.includes(r.id)));
check("it greets the alternative vendor", d.body.startsWith(`Hello ${raque.name},`));
// A robot asked from another vendor brings that vendor's software line.
const [abb] = altGroups([sentKey("GR-01", 0)], res.rows, ovr, asks);
check("a linked line comes with the same vendor's option", abb.lines.map((l) => `${l.row.id}:${l.row.optIndex}`).join() === "GR-01:0,GR-02:0" && /^ABB/.test(abb.lines[1].row.option.vendor), abb.lines.map((l) => l.row.option.vendor).join(" | "));
const two = altGroups([sentKey("DN-01", 1), sentKey("DN-01", 2)], res.rows, ovr, asks);
check("one group per vendor", two.length === 2 && new Set(two.map((g) => g.name)).size === 2);

// ---- "Also ask" defaults ----
const dnAlts = altOptions(dn, ovr, RULES);
const byIdx = Object.fromEntries(dnAlts.map((a) => [a.idx, a]));
check("DN-01: Raque passes the food rules and is ticked", byIdx[1]?.on === true && !byIdx[1].fails.length);
check("DN-01: QUPAQ fails a food rule, unticked, with a reason", byIdx[2]?.on === false && byIdx[2].fails.length > 0 && /^Fails /.test(failText(byIdx[2].fails)), byIdx[2] && failText(byIdx[2].fails));
check("the plan's own option is never listed", !dnAlts.some((a) => a.idx === dn.optIndex));
// Catalog options (distributor, buy online) have a list price: never listed.
const withCatalog = res.rows.filter((r) => r.path === "rfq" && r.qty > 0 && r.line.options.some((o, i) => i !== r.optIndex && o.purchase_path !== "rfq"));
check("catalog alternatives are excluded", withCatalog.length > 0 && withCatalog.every((r) => altOptions(r, ovr, RULES).every((a) => a.option.purchase_path === "rfq")), `${withCatalog.length} lines with catalog alternatives`);
check("same-vendor alternatives are excluded (GR-04: both Schmalz)", altOptions(row("GR-04"), ovr, RULES).length === 0);
check("design-choice options are excluded (CR-02's SCARA)", !altOptions(row("CR-02"), ovr, RULES).some((a) => a.option.scenario_option));
const all = res.rows.filter((r) => r.path === "rfq" && r.qty > 0).flatMap((r) => altOptions(r, ovr, RULES));
check("every default matches the food rules: passes ticked, fails unticked", all.every((a) => a.on === !a.fails.length) && all.some((a) => !a.on) && all.some((a) => a.on), `${all.filter((a) => a.on).length} on, ${all.filter((a) => !a.on).length} off`);

console.log(failed ? `\n${failed} check(s) failed` : "\nall competing-quote checks passed");
process.exit(failed ? 1 : 0);
