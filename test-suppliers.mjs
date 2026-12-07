// Checks for suppliers.js (parts only: services are quoted apart and are not on the page). Run: node page/dashboard/test-suppliers.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyCorrections, compute, defaultSelection, isPart } from "./model.js";
import { lineSetsGoLive, rowSlack, SHARE_FLAG, setsGoLive, suppliers } from "./suppliers.js";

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
check("custom-built parts sit under custom fabrication, a small share", ["CR-01", "CR-02", "GR-06"].every((id) => fab?.rows.some((x) => x.id === id)) && fab.share < 0.1, `${(fab.share * 100).toFixed(1)}%`);
// The vendor of the line 09-lead-time-basis says sets go-live has no slack in the slow case (the lidder,
// Hinds-Bock, set it under the old lead times; in the fast case several lines tie or lead).
const critVendor = list.find((v) => v.rows.some((x) => x.id === D.critical_path.sets_go_live.split(" ")[0]));
check(`${critVendor.name} sets go-live (no slack, slow case)`, critVendor.slack.high === 0, `${critVendor.slack.low}/${critVendor.slack.high}`);
// The tag goes only on vendors with no slack in both cases; a zero in the slow case alone ties most RFQ vendors.
const tagged = list.filter(setsGoLive);
check("'Sets go-live' marks only vendors with no slack in both cases", tagged.length > 0 && tagged.length <= 4 && tagged.every((v) => v.slack.low === 0 && v.slack.high === 0) && list.filter((v) => v.slack?.high === 0).length > tagged.length, tagged.map((v) => v.name).join(", "));
// The BOM and Review quotes use the same rule per line: the tagged vendors are exactly the vendors of tagged lines.
const critLines = res.schedule.high.items.filter((x) => lineSetsGoLive(x.id, res)).map((x) => x.id);
check("'Sets go-live' lines are few and match the tagged vendors", critLines.length > 0 && critLines.length < res.schedule.high.items.filter((x) => x.float === 0).length && list.filter((v) => v.rows.some((x) => critLines.includes(x.id))).every(setsGoLive) && tagged.every((v) => v.rows.some((x) => critLines.includes(x.id))), critLines.join(" "));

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

check("the flag is share of parts spend over 40%", SHARE_FLAG === 0.4 && list.every((v) => v.flag === v.share > SHARE_FLAG));

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
