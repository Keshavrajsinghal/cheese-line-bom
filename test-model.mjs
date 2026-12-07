// Checks model.js against the figures written in 08-bom-final.json.
// Run from anywhere: node page/dashboard/test-model.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyCorrections, compute, defaultSelection, namedSetter, TIERS } from "./model.js";

const here = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(join(here, "data.json"), "utf8"));
// Fidelity checks run without the page-side re-picks, so they compare against the BOM file as written.
const pageOverrides = JSON.parse(readFileSync(join(here, "overrides.json"), "utf8"));
const overrides = { ...pageOverrides, pick_overrides: [] };
// They also leave out lines added on the page (overrides.added_lines), checked at the end.
const data = applyCorrections(raw, { ...pageOverrides, added_lines: null });

let failures = 0;
const near = (a, b, tol = 2) => Math.abs(a - b) <= tol;
function check(label, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
}
const fmt = (x) => `${Math.round(x.low)}-${Math.round(x.high)}`;

const def = defaultSelection(data);
const base = compute(data, overrides, def);
const td = data.totals_default;

check("88 BOM lines", base.rows.length === 88, `${base.rows.length}`);
check("hardware total", near(base.totals.hardware.low, td.hardware_usd.low, 5) && near(base.totals.hardware.high, td.hardware_usd.high, 5), `${fmt(base.totals.hardware)} vs ${fmt(td.hardware_usd)}`);
check("spares total", near(base.totals.spares.low, td.spares_usd.low, 5) && near(base.totals.spares.high, td.spares_usd.high, 5), `${fmt(base.totals.spares)} vs ${fmt(td.spares_usd)}`);
check("services total", near(base.totals.services.low, td.services_usd.low) && near(base.totals.services.high, td.services_usd.high), fmt(base.totals.services));
check("grand total", near(base.totals.total.low, td.grand_total_usd.low, 10) && near(base.totals.total.high, td.grand_total_usd.high, 10), `${fmt(base.totals.total)} vs ${fmt(td.grand_total_usd)}`);
for (const [st, v] of Object.entries(td.by_station_usd)) {
  const got = base.byStation.get(st);
  check(`station ${st}`, got && near(got.low, v.low, 5) && near(got.high, v.high, 5), got ? `${fmt(got)} vs ${fmt(v)}` : "missing");
}
for (const row of base.rows) {
  const e = row.line.extended_default_usd;
  if (!near(row.ext.low, e.low, 1) || !near(row.ext.high, e.high, 1)) check(`line ${row.id} extended`, false, `${fmt(row.ext)} vs ${fmt(e)}`);
}

// Schedule
const cp = data.critical_path;
check("go-live low", base.schedule.low.goLive === cp.go_live_weeks.low, `${base.schedule.low.goLive}`);
check("go-live high", base.schedule.high.goLive === cp.go_live_weeks.high, `${base.schedule.high.goLive}`);
check("last delivery", base.schedule.low.lastDelivery === cp.last_delivery_week.low && base.schedule.high.lastDelivery === cp.last_delivery_week.high);
check("FAT start", base.schedule.low.fatStart === cp.fat_start_week.low && base.schedule.high.fatStart === cp.fat_start_week.high);
// critical_path now comes from 09-lead-time-basis.json: one longest_chains list with {low, high} weeks.
// 09 names one line; lines that arrive the same week tie, so check it is among the last arrivals (slow case).
const setById = cp.sets_go_live.split(" ")[0];
const setBy = base.schedule.high.items.find((x) => x.id === setById);
check(`${setById} sets go-live`, setBy?.arrives === base.schedule.high.lastDelivery, `${setBy?.arrives} vs ${base.schedule.high.lastDelivery}`);
for (const c of ["low", "high"]) {
  for (const ch of cp.longest_chains) {
    const it = base.schedule[c].items.find((x) => x.id === ch.id);
    check(`${c} chain ${ch.id}`, it && it.order === ch.order_week[c] && it.arrives === ch.arrives_week[c], it ? `order ${it.order} arrives ${it.arrives}` : "missing");
  }
}
// 09 ranks longest_chains by the slow case only (08 had a list per case), so the top-N check is slow case.
{
  const want = cp.longest_chains.map((x) => x.arrives_week.high).join(",");
  const got = base.schedule.high.items.slice(0, cp.longest_chains.length).map((x) => x.arrives).join(",");
  check(`high top ${cp.longest_chains.length} arrival weeks`, want === got, `${got} vs ${want}`);
}
// Float per chain from 09's figures (08's order_first floats predate the revised lead times).
for (const ch of cp.longest_chains) {
  const it = base.schedule.high.items.find((x) => x.id === ch.id);
  const want = cp.last_delivery_week.high - ch.arrives_week.high;
  check(`float ${ch.id}`, it && it.float === want, it ? `float ${it.float} vs ${want}` : "missing");
}
// Parts versus integration: parts = hardware + spares; the grand total adds the services lines.
const sum = (a, b) => ({ low: a.low + b.low, high: a.high + b.high });
check("parts total = hardware + spares", near(base.totals.parts.low, sum(base.totals.hardware, base.totals.spares).low, 0.01) && near(base.totals.parts.high, sum(base.totals.hardware, base.totals.spares).high, 0.01), fmt(base.totals.parts));
check("total = parts + services", near(base.totals.total.low, sum(base.totals.parts, base.totals.services).low, 0.01) && near(base.totals.total.high, sum(base.totals.parts, base.totals.services).high, 0.01));
// Parts delivered (last hardware arrival) is separate from go-live, which adds the integration phases.
{
  const a = cp.assumptions;
  const pd = base.schedule.partsDelivered;
  check("parts delivered = last delivery per case", pd.low === base.schedule.low.lastDelivery && pd.high === base.schedule.high.lastDelivery && pd.low === cp.last_delivery_week.low && pd.high === cp.last_delivery_week.high, `week ${pd.low}-${pd.high}`);
  const after = (i) => a.assembly_debug_weeks[i] + a.fat_weeks[i] + a.ship_install_weeks[i] + a.sat_weeks[i];
  check("go-live = parts delivered + assembly + FAT + ship/install + SAT", base.schedule.goLive.low === pd.low + after(0) && base.schedule.goLive.high === pd.high + after(1), `${pd.low}+${after(0)}, ${pd.high}+${after(1)}`);
  const late = compute(data, overrides, def, { "RE-01": 2 });
  const moved = late.schedule.partsDelivered.high - pd.high;
  check("a later part moves parts delivered and go-live by the same weeks", moved > 0 && late.schedule.goLive.high - base.schedule.goLive.high === moved, `+${moved} wk`);
}
// Ties for the last delivery: the line 09 names wins when it is among them; otherwise no single line.
{
  const named = namedSetter(data);
  const hi = base.schedule.high;
  const lo = base.schedule.low;
  check(`slow case: ${hi.tied.length} lines tie at week ${hi.lastDelivery}, ${named} (named by 09) sets it`, hi.tied.length > 1 && hi.tied.some((x) => x.id === named) && hi.setBy?.id === named && hi.items[0].id === named);
  check(`fast case: ${lo.tied.length} lines tie at week ${lo.lastDelivery}, none named, so no single setter`, lo.tied.length > 1 && !lo.tied.some((x) => x.id === named) && lo.setBy === null, lo.tied.map((x) => x.id).join(" "));
  check("tied lines all arrive at the last delivery and none later", lo.tied.every((x) => x.arrives === lo.lastDelivery) && lo.items.every((x) => x.arrives <= lo.lastDelivery));
  // A pick that makes one line arrive alone last: that line sets it, named or not.
  const alone = compute(data, overrides, def, { "RE-01": 2 });
  check("a single latest line sets the last delivery", alone.schedule.high.tied.length === 1 && alone.schedule.high.setBy?.id === "RE-01");
  // Named line not tied: with the named line removed from 09's text, the slow-case tie has no setter.
  const unnamed = compute({ ...data, critical_path: { ...cp, sets_go_live: "" } }, overrides, def);
  check("with no named line, a tie has no single setter", unnamed.schedule.high.setBy === null && unnamed.schedule.high.tied.length === hi.tied.length);
}
// 09: food trials run alongside the quote round, so no order waits for them.
check("no line waits for the food trials", base.rows.every((x) => !x.gated));

// Throughput
const tb = data.throughput_model.base;
check("base throughput", Math.round(base.throughput.good) === tb.good_per_hr && Math.round(base.throughput.made) === tb.made_per_hr, `${base.throughput.good.toFixed(1)}`);

// Each scenario option on its own: hardware change, plates/hr, go-live.
for (const s of data.scenarios) {
  for (const o of s.options) {
    if (o.is_default) continue;
    const res = compute(data, overrides, { ...def, [s.id]: o.id });
    // The JSON's cost_effect_usd is hardware plus spares (SP-06 and robot spares move with the machines).
    const dl = res.totals.hardware.low + res.totals.spares.low - base.totals.hardware.low - base.totals.spares.low;
    const dh = res.totals.hardware.high + res.totals.spares.high - base.totals.hardware.high - base.totals.spares.high;
    const lo = Math.min(dl, dh);
    const hi = Math.max(dl, dh);
    const ce = o.cost_effect_usd;
    check(`${o.id} hardware+spares change`, near(lo, ce.low, 5) && near(hi, ce.high, 5), `${Math.round(lo)}..${Math.round(hi)} vs ${ce.low}..${ce.high}`);
    check(`${o.id} plates/hr`, Math.round(res.throughput.good) === o.throughput.good_per_hr, `${res.throughput.good.toFixed(1)} vs ${o.throughput.good_per_hr}`);
    check(`${o.id} go-live unchanged`, res.schedule.low.goLive === cp.go_live_weeks.low && res.schedule.high.goLive === cp.go_live_weeks.high, `${res.schedule.low.goLive}-${res.schedule.high.goLive}`);
  }
}
for (const combo of data.throughput_model.combinations_checked ?? []) {
  const sel = { ...def };
  for (const id of combo.options) sel[id.slice(0, 5)] = id;
  const res = compute(data, overrides, sel);
  check(`combo ${combo.options.join("+")} plates/hr`, Math.round(res.throughput.good) === combo.good_per_hr, `${res.throughput.good.toFixed(1)} vs ${combo.good_per_hr}`);
}

// Confidence tiers (sibling note: 21 / 12 / 27 / 27 before the BOM item review; the review's new picks for
// GR-07, I1-01, LW-01, LW-10, LW-14, LW-21, RE-03 and SP-07 are judgment-priced until quoted, so 18 / 11 / 23 / 35; the line
// redesign (15) adds OF-06 and new first options for GR-06, AP-03 and RE-01, all judgment-priced: 18 / 11 / 21 / 38 now)
const counts = Object.fromEntries(TIERS.map((t) => [t.key, base.rows.filter((x) => x.tier === t.key).length]));
check("tier counts", counts.list === 18 && counts.partial === 11 && counts.anchored === 21 && counts.judgment === 38, JSON.stringify(counts));
for (const t of TIERS) {
  const v = base.byTier.get(t.key);
  console.log(`     ${t.label}: ${fmt(v)} (${((v.low / base.totals.total.low) * 100).toFixed(1)}% / ${((v.high / base.totals.total.high) * 100).toFixed(1)}%)`);
}
check("RFQ lines (all 88)", data.lines.filter((l) => l.options[0].purchase_path === "rfq").length === 53);
console.log(`     RFQ lines bought by default: ${base.rfqCount} of ${base.boughtCount}`);
check("OF-01 corrected", !base.rows.find((x) => x.id === "OF-01").option.vendor.includes("Rockwell"));

// Page-side re-picks: vendor changes, no cost or go-live change.
const page = compute(data, pageOverrides, def);
for (const p of pageOverrides.pick_overrides ?? []) {
  for (const id of p.ids) {
    const row = page.rows.find((x) => x.id === id);
    check(`re-pick ${id} -> ${p.vendor_match}`, row?.option.vendor.includes(p.vendor_match) && row.repick === p, row?.option.vendor);
  }
}
check("re-picks keep the total", near(page.totals.total.low, base.totals.total.low) && near(page.totals.total.high, base.totals.total.high), `${fmt(page.totals.total)}`);
check("re-picks keep go-live", page.schedule.goLive.low === base.schedule.goLive.low && page.schedule.goLive.high === base.schedule.goLive.high, `${page.schedule.goLive.low}-${page.schedule.goLive.high}`);

// Reader's own picks (compute's 4th argument): the line switches to that option at its listed
// price and lead time; everything else stays put.
{
  const extOf = (res, id) => res.rows.find((x) => x.id === id).ext;
  const dn = data.lines.find((l) => l.id === "DN-01");
  const alt = compute(data, pageOverrides, def, { "DN-01": 1 });
  const row = alt.rows.find((x) => x.id === "DN-01");
  check("pick DN-01 alternative 1", row.option === dn.options[1] && row.userPick, row.option.vendor);
  const want = dn.options[1].unit_price_usd;
  check("pick prices the line at the option's listed price", near(row.ext.low, want.low * row.qty) && near(row.ext.high, want.high * row.qty), fmt(row.ext));
  const dTotal = alt.totals.total.high - page.totals.total.high;
  // SP-06 spares are a share of the listed machines' price, so they follow DN-01.
  const dLine = ["DN-01", "SP-06"].reduce((s, id) => s + extOf(alt, id).high - extOf(page, id).high, 0);
  check("pick changes the total by the line's change (plus SP-06's share) only", near(dTotal, dLine), `${Math.round(dTotal)} vs ${Math.round(dLine)}`);

  const back = compute(data, pageOverrides, def, { "GR-01": 0 });
  const gr = back.rows.find((x) => x.id === "GR-01");
  check("pick back to the BOM's own option undoes a page re-pick", gr.option.vendor.includes("ABB") && gr.userPick && !gr.repick, gr.option.vendor);

  // price_used_usd belongs to the plan's pick (KUKA, re-picked on the page); the BOM's first option (ABB) is
  // priced at its own estimate when the reader picks it, so the pick moves the parts total.
  const gr1 = data.lines.find((l) => l.id === "GR-01");
  const kuka = page.rows.find((x) => x.id === "GR-01");
  check("the plan's pick is priced at the BOM's price_used_usd", kuka.optIndex === kuka.recIndex && near(kuka.unit.low, gr1.price_used_usd.low) && near(kuka.unit.high, gr1.price_used_usd.high), fmt(kuka.unit));
  check("an option that isn't the plan's pick is priced at its own estimate", near(gr.unit.low, gr1.options[0].unit_price_usd.low) && near(gr.unit.high, gr1.options[0].unit_price_usd.high) && gr.unit.high !== gr1.price_used_usd.high, fmt(gr.unit));
  check("picking ABB for GR-01 raises the parts total", back.totals.parts.low > page.totals.parts.low && back.totals.parts.high > page.totals.parts.high, `${fmt(page.totals.parts)} -> ${fmt(back.totals.parts)}`);

  const same = compute(data, pageOverrides, def, { "GR-01": 1 });
  check("picking the recommended option is not a pick", !same.rows.find((x) => x.id === "GR-01").userPick);

  const cr = data.lines.find((l) => l.id === "CR-02");
  const scIdx = cr.options.findIndex((o) => o.scenario_option);
  const noSc = compute(data, pageOverrides, def, { "CR-02": scIdx });
  check("scenario-only options can't be picked by hand", noSc.rows.find((x) => x.id === "CR-02").optIndex === 0);
  const scara = compute(data, pageOverrides, { ...def, "SC-08": "SC-08-B" }, { "CR-02": 1 === scIdx ? 2 : 1 });
  check("a scenario replacement wins over a pick", scara.rows.find((x) => x.id === "CR-02").replacedBy && !scara.rows.find((x) => x.id === "CR-02").userPick);

  // Revised alternatives (09b) put the lidder options at 6-10 wk, so the slow pick is now the Nefab tray
  // (RE-01 option 2 since the redesign put stock kit trays first; 9-12 wk). Go-live moves by how far its arrival passes the current last delivery.
  const re = data.lines.find((l) => l.id === "RE-01");
  const slow = compute(data, pageOverrides, def, { "RE-01": 2 });
  const extra = data.critical_path.assumptions.rfq_weeks[1] + re.options[2].lead_time_weeks.high - page.schedule.high.lastDelivery;
  check("a slower tray pick moves go-live", extra > 0 && slow.schedule.goLive.high === page.schedule.goLive.high + extra, `${page.schedule.goLive.high} -> ${slow.schedule.goLive.high} (+${extra} wk)`);
}

// Lines added on the page: placed after their anchor, priced at qty x unit, and they change
// hardware by exactly their own extended price (no schedule effect for short-lead catalog items).
{
  const added = pageOverrides.added_lines?.lines ?? [];
  const full = applyCorrections(raw, pageOverrides);
  const withAdded = compute(full, pageOverrides, def);
  check(`${88 + added.length} lines with page additions`, withAdded.rows.length === 88 + added.length);
  let dHw = { low: 0, high: 0 };
  for (const a of added) {
    const i = full.lines.findIndex((l) => l.id === a.id);
    check(`${a.id} placed after ${a.after}`, full.lines[i - 1]?.id === a.after);
    const row = withAdded.rows.find((x) => x.id === a.id);
    const want = { low: a.price_used_usd.low * a.default_qty, high: a.price_used_usd.high * a.default_qty };
    check(`${a.id} priced at qty x unit`, near(row.ext.low, want.low) && near(row.ext.high, want.high) && near(want.low, a.extended_default_usd.low) && near(want.high, a.extended_default_usd.high), fmt(row.ext));
    dHw = { low: dHw.low + row.ext.low, high: dHw.high + row.ext.high };
  }
  const hw = withAdded.totals.hardware;
  check("added lines change hardware by their own price only", near(hw.low - page.totals.hardware.low, dHw.low) && near(hw.high - page.totals.hardware.high, dHw.high), `+${fmt(dHw)}`);
  check("added lines keep go-live", withAdded.schedule.goLive.low === page.schedule.goLive.low && withAdded.schedule.goLive.high === page.schedule.goLive.high);
  // The rail's default Parts figure, as the page shows it ($278-533k).
  check("default parts total is $278,449-533,430", near(withAdded.totals.parts.low, 278448.93, 0.01) && near(withAdded.totals.parts.high, 533429.85, 0.01), fmt(withAdded.totals.parts));
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
