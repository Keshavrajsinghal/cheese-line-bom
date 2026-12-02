// Checks for suppliers.js (parts only: services are quoted apart, on the Integration tab). Run: node page/dashboard/test-suppliers.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyCorrections, compute, defaultSelection, isPart, pickable } from "./model.js";
import { HOLD, linkGroups, MIXED, moves, rowSlack, SHARE_FLAG, scoreMove, suppliers } from "./suppliers.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
const ovr = read("overrides.json");
const D = applyCorrections(read("data.json"), ovr);
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failed++;
};

const sel = defaultSelection(D);
const res = compute(D, ovr, sel);
const list = suppliers(res, ovr);
const by = (n) => list.find((v) => v.name === n);
const bought = res.rows.filter((x) => x.qty > 0 && isPart(x));

check("every bought part is under exactly one vendor", list.reduce((n, v) => n + v.rows.length, 0) === bought.length && new Set(list.flatMap((v) => v.rows.map((x) => x.id))).size === bought.length);
check("shares of parts spend add up to 100%", Math.abs(list.reduce((s, v) => s + v.share, 0) - 1) < 1e-9);
check("no services line is under any vendor", !list.some((v) => v.rows.some((x) => !isPart(x))));
// With services out, no parts vendor passes the flag (the Integrator was 49% of all spend mostly from services).
check(`no vendor is over ${SHARE_FLAG * 100}% of parts spend`, !list.some((v) => v.flag), `largest: ${list[0].name} ${(list[0].share * 100).toFixed(1)}%`);
const fab = by("Custom fabrication (integrator or machine shop)");
check("custom-built parts sit under custom fabrication, a small share", ["OF-01", "CR-01", "I1-02", "I2-02"].every((id) => fab?.rows.some((x) => x.id === id)) && fab.share < 0.1, `${(fab.share * 100).toFixed(1)}%`);
// The vendor of the line 09-lead-time-basis says sets go-live has no slack in the slow case (the lidder,
// Hinds-Bock, set it under the old lead times; in the fast case several lines tie or lead).
const critVendor = list.find((v) => v.rows.some((x) => x.id === D.critical_path.sets_go_live.split(" ")[0]));
check(`${critVendor.name} sets go-live (no slack, slow case)`, critVendor.slack.high === 0, `${critVendor.slack.low}/${critVendor.slack.high}`);

// Slack is the most a vendor can slip without moving go-live: shift by it (no change), then by one more (moves 1 week).
const shiftLeads = (ids, k) => ({
  ...D,
  lines: D.lines.map((l) => {
    const row = res.rows.find((x) => x.id === l.id);
    if (!ids.has(l.id)) return l;
    const s = (w) => ({ low: w.low + k, high: w.high + k });
    return { ...l, lead_used_weeks: s(l.lead_used_weeks), options: l.options.map((o, i) => (i === row.optIndex ? { ...o, lead_time_weeks: s(o.lead_time_weeks) } : o)) };
  }),
});
const shiftPhase = (key, k) => ({ ...D, critical_path: { ...D.critical_path, assumptions: { ...D.critical_path.assumptions, [key]: D.critical_path.assumptions[key].map((w) => w + k) } } });
const go = (data) => compute(data, ovr, sel).schedule.goLive;
const base = res.schedule.goLive;
const probe = (name, mk, s) => {
  for (const c of ["low", "high"]) {
    const at = go(mk(s[c]))[c];
    const past = go(mk(s[c] + 1))[c];
    check(`${name}: ${c} case can slip ${s[c]} wk`, at === base[c] && past === base[c] + 1, `go-live ${at} then ${past}`);
  }
};
let probed = 0;
for (const v of list) {
  if (!v.slack) continue;
  const ids = new Set(v.rows.filter((x) => x.kind === "hardware").map((x) => x.id));
  probe(v.name, (k) => shiftLeads(ids, k), v.slack);
  probed++;
}
check("slack probed for every hardware vendor", probed > 20, `${probed} vendors`);
// Services and spares are not on the parts schedule; 09's food trials run alongside, so a long slip moves nothing.
check("services lines have no slack figure", res.rows.filter((x) => !isPart(x)).every((x) => rowSlack(x, res) === null));
check("food trials slipping 20 weeks leave go-live alone", go(shiftPhase("food_trials_weeks", 20)).high === base.high);

const ms = moves(D, ovr, sel, {}, res);
for (const m of ms) console.log(`     ${m.to} <- ${m.from}: ${m.lines.map((l) => l.id).join(", ")}${m.removes ? " (removes vendor)" : ""}`);
check("moves only use options that pass the food rules and can be picked", ms.every((m) => m.lines.every((l) => l.option.compliance_overall !== "fails" && pickable(l.row.line, l.idx))));
check("no move involves a services line", ms.every((m) => m.lines.every((l) => isPart(l.row))));
check("no move involves a mixed vendor or a held line", ms.every((m) => !MIXED.has(m.to) && !MIXED.has(m.from) && m.lines.every((l) => !HOLD[l.id])));
check("a move that removes a vendor drops the count by one", ms.every((m) => m.vendors.after === m.vendors.before - (m.removes ? 1 : 0)));
const kuka = ms.find((m) => m.to === "KUKA Robotics" && m.from === "Yaskawa Motoman");
check("KUKA can take AP-01 and AP-02 from Yaskawa", kuka?.lines.map((l) => l.id).join() === "AP-01,AP-02" && kuka.removes);
check("that move flags the 0 C rating KUKA has not confirmed", kuka.lines[0].lost.includes("Rated to operate at 0 C or lower"));
const after = compute(D, ovr, sel, kuka.picks);
check("a move's cost matches the page with its picks (parts)", after.totals.parts.low - res.totals.parts.low === kuka.cost.low && after.totals.parts.high - res.totals.parts.high === kuka.cost.high);

check("the KUKA move is conditional (loses the 0 C rating in writing)", kuka.conditional && !kuka.dependence);
const blocks = linkGroups(kuka, ovr);
check("the arm and its software move as one block", blocks.length === 1 && blocks[0].map((l) => l.id).join() === "AP-01,AP-02");
const half = scoreMove(D, ovr, sel, {}, res, kuka, ["AP-01"]);
check("moving only AP-01 keeps Yaskawa on the order", !half.removes && half.fromLeft === 1 && half.vendors.after === half.vendors.before && half.moving.join() === "AP-01");
const toFab = ms.find((m) => m.to === "Custom fabrication (integrator or machine shop)");
check("moving fab parts to custom fabrication is not more dependence (share of parts stays under the flag)", toFab && toFab.dependence === false && toFab.toShare.after < SHARE_FLAG, toFab ? `${(toFab.toShare.after * 100).toFixed(1)}%` : "no such move");
check("the flag is share of parts spend over 40%", SHARE_FLAG === 0.4 && list.every((v) => v.flag === v.share > SHARE_FLAG));
const nDep = ms.filter((m) => m.dependence).length;
check("more-dependence moves sort last", ms.slice(ms.length - nDep).every((m) => m.dependence), `${nDep} such moves`);

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
