// Pure computation for the procurement dashboard. No DOM access, so Node can test it.
// Input: data.json (built from 08-bom-final.json) plus overrides.json.
// Every figure on the page comes from compute(data, overrides, selection).

export const HARDWARE = "hardware";
export const SPARES = "spares";
export const SERVICES = "services";

const SPARES_STATION = "Spares and wear";
const SERVICES_STATION = "Services";

export const TIERS = [
  { key: "list", label: "List price", hint: "Price copied from a vendor or distributor page." },
  { key: "partial", label: "Partly listed", hint: "Listed parts plus an estimated remainder, or a distributor snippet." },
  { key: "anchored", label: "Estimated from a source", hint: "AI estimate built from a cited anchor: a category guide, an analogy or published hourly rates." },
  { key: "judgment", label: "Judgment", hint: "AI estimate with no cited page." },
];

export const PATHS = {
  rfq: "RFQ",
  distributor: "Distributor",
  buy_online: "Buy online",
};

export const COMPLIANCE = {
  confirmed: "Confirmed",
  vendor_must_confirm: "Vendor must confirm",
  fails: "Fails",
};

const r = (lo, hi) => ({ low: lo, high: hi });
const add = (a, b) => r(a.low + b.low, a.high + b.high);
const scale = (a, k) => r(a.low * k, a.high * k);
const ZERO = r(0, 0);

export function costKind(station) {
  if (station === SPARES_STATION) return SPARES;
  if (station === SERVICES_STATION) return SERVICES;
  return HARDWARE;
}

/** A part (hardware or spares), as opposed to an integration service line. */
export const isPart = (row) => row.kind !== SERVICES;

export function tierOf(option) {
  const c = option.price_confidence;
  if (c === "high") return "list";
  if (c === "medium") return "partial";
  return option.price_source_url ? "anchored" : "judgment";
}

export function defaultSelection(data) {
  const sel = {};
  for (const s of data.scenarios) sel[s.id] = s.default;
  return sel;
}

/** Apply page-side corrections (overrides.json) to a deep copy of the data. */
export function applyCorrections(data, overrides) {
  const d = structuredClone(data);
  for (const c of overrides.corrections ?? []) {
    const line = d.lines.find((l) => l.id === c.id);
    if (!line) continue;
    const opt = line.options.find((o) => o.rank === (c.option_rank ?? "recommended")) ?? line.options[0];
    Object.assign(opt, c.set ?? {});
    if (c.append_note) opt.price_note = `${opt.price_note} ${c.append_note}`.trim();
    opt.corrected = c.summary;
    const of = d.order_first.find((o) => o.id === c.id);
    if (of && c.set?.vendor) of.vendor = c.set.vendor;
  }
  // Lines added on the page (overrides.added_lines), each placed after its `after` line.
  for (const a of overrides.added_lines?.lines ?? []) {
    const { after, ...line } = structuredClone(a);
    const at = d.lines.findIndex((l) => l.id === after);
    d.lines.splice(at >= 0 ? at + 1 : d.lines.length, 0, line);
  }
  return d;
}

function selectedOptions(data, sel) {
  const out = [];
  for (const s of data.scenarios) {
    const opt = s.options.find((o) => o.id === sel[s.id]) ?? s.options.find((o) => o.id === s.default);
    out.push({ scenario: s, option: opt });
  }
  return out;
}

function isGated(line, gate) {
  if (!gate) return false;
  if (gate.exclude_ids?.includes(line.id)) return false;
  if (gate.include_ids?.includes(line.id)) return true;
  return gate.categories?.includes(line.category) ?? false;
}

/** Option index the page recommends for a line: the page-side re-pick if any, else the BOM's first option. */
export function recommendedIndex(line, overrides) {
  const pick = (overrides.pick_overrides ?? []).find((p) => p.ids.includes(line.id));
  const i = pick ? line.options.findIndex((o) => o.vendor.includes(pick.vendor_match)) : -1;
  return i >= 0 ? i : 0;
}

/** Can the reader pick this option by hand? Options that belong to a scenario come only with that scenario. */
export const pickable = (line, i) => i >= 0 && i < line.options.length && !line.options[i].scenario_option;

/**
 * Compute every figure the page shows for one scenario selection.
 * `picks` maps a line ID to the option index the reader chose instead of the recommendation.
 * Returns { rows, totals, schedule, throughput, ... }. totals.parts = hardware + spares; totals.total adds services.
 * schedule.partsDelivered = last hardware arrival; schedule.goLive = that + assembly, FAT, ship/install and SAT.
 */
export function compute(data, overrides, sel, picks = {}) {
  const chosen = selectedOptions(data, sel);
  const selectedIds = new Set(chosen.map((c) => c.option.id));

  // Quantity deltas and price overrides from the selected scenario options.
  const qtyDelta = new Map();
  const optionOverride = new Map();
  const scenarioNotes = new Map();
  for (const { option } of chosen) {
    for (const q of option.qty_deltas ?? []) qtyDelta.set(q.id, (qtyDelta.get(q.id) ?? 0) + q.qty_delta);
    for (const p of option.price_overrides ?? []) optionOverride.set(p.id, { use: p.use_option_with_scenario_option, by: option });
    if (option.is_default) continue;
    for (const b of option.bom_changes ?? []) {
      if (b.note) scenarioNotes.set(b.id, [...(scenarioNotes.get(b.id) ?? []), `${option.id}: ${b.note}`]);
    }
  }

  // Station order as in the BOM.
  const stations = [];
  for (const l of data.lines) if (!stations.includes(l.station)) stations.push(l.station);

  const rows = data.lines.map((line, index) => {
    const qty = Math.max(0, line.default_qty + (qtyDelta.get(line.id) ?? 0));
    // Page-side re-pick (overrides.pick_overrides), then the reader's own pick, then scenario
    // replacements, which win.
    const pick = (overrides.pick_overrides ?? []).find((p) => p.ids.includes(line.id));
    const recIndex = recommendedIndex(line, overrides);
    let optIndex = recIndex;
    const own = picks[line.id];
    const userPick = own !== undefined && own !== recIndex && pickable(line, own);
    if (userPick) optIndex = own;
    const ov = optionOverride.get(line.id);
    let replaced = false;
    if (ov) {
      const i = line.options.findIndex((o) => o.scenario_option === ov.use);
      if (i >= 0) {
        optIndex = i;
        replaced = true;
      }
    }
    const option = line.options[optIndex];
    let unit;
    let tooling = ZERO;
    let priceBasis = line.price_used_basis;
    const breaks = option.qty_price_breaks;
    if (breaks?.length) {
      const b = breaks.find((x) => selectedIds.has(x.scenario_option)) ?? breaks.find((x) => x.qty === qty) ?? breaks[0];
      unit = b.unit_price_usd;
      if (option.tooling_usd) tooling = option.tooling_usd;
      priceBasis = `quantity break for ${b.scenario_option} (${b.qty})${option.tooling_usd ? " plus one-time tooling" : ""}`;
    } else if (optIndex === recIndex) {
      // price_used_usd is the price of the line's plan pick (with any material premium): the BOM's first
      // option, or the page-side re-pick (GR-01's KUKA delta). Every other option is priced at its own estimate.
      unit = line.price_used_usd;
    } else {
      unit = option.unit_price_usd;
      priceBasis = option.scenario_option ? `${option.scenario_option} option, at its listed price` : userPick ? "your pick, at its listed price" : "re-picked on this page, at its listed price";
    }
    // lead_used_weeks is the BOM's first option's lead time (build_data.py syncs it from options[0]).
    const lead = optIndex === 0 && !breaks?.length ? line.lead_used_weeks : option.lead_time_weeks;
    return {
      index,
      id: line.id,
      line,
      option,
      optIndex,
      alternatives: line.options.filter((_, i) => i !== optIndex),
      station: line.station,
      kind: costKind(line.station),
      qty,
      unit,
      tooling,
      priceBasis,
      ext: qty > 0 ? add(scale(unit, qty), tooling) : ZERO,
      lead,
      path: option.purchase_path,
      compliance: option.compliance_overall,
      tier: tierOf(option),
      // Trial-gated lines wait for the food trials only while the data says trials hold back orders
      // (09-lead-time-basis: trials now run alongside, so build_data.py sets trials_gate_orders false).
      gated: data.critical_path.assumptions.trials_gate_orders !== false && isGated(line, overrides.trial_gated),
      extra: false,
      replacedBy: replaced ? ov.by : null,
      repick: optIndex > 0 && !ov && pick && !userPick ? pick : null,
      recIndex,
      userPick: userPick && !replaced,
      scenarioNotes: scenarioNotes.get(line.id) ?? [],
    };
  });

  // Scenario-only items (e.g. the SCARA controller).
  for (const item of data.scenario_items ?? []) {
    if (!selectedIds.has(item.scenario_option)) continue;
    const scOpt = chosen.find((c) => c.option.id === item.scenario_option)?.option;
    const anchorId = scOpt?.price_overrides?.[0]?.id ?? scOpt?.bom_changes?.[0]?.id;
    const anchor = rows.find((x) => x.id === anchorId);
    const extraDef = scOpt?.extra_items?.find((e) => e.component === item.component);
    const option = item.options[0];
    const line = {
      id: item.id,
      group: item.group,
      station: anchor?.station ?? "Line-wide",
      category: "scenario item",
      component: item.component,
      default_qty: 0,
      bom_qty: item.qty,
      food_exposure: extraDef?.food_exposure ?? "outside",
      options: item.options,
      line_note: `Only bought with ${item.scenario_option}.`,
      open_questions: [],
      qty_basis: `Scenario ${item.scenario_option}`,
    };
    rows.push({
      index: rows.length,
      id: item.id,
      line,
      option,
      optIndex: 0,
      alternatives: item.options.slice(1),
      station: line.station,
      kind: HARDWARE,
      qty: item.qty,
      unit: option.unit_price_usd,
      tooling: ZERO,
      priceBasis: "scenario item, selected option",
      ext: scale(option.unit_price_usd, item.qty),
      lead: option.lead_time_weeks,
      path: option.purchase_path,
      compliance: option.compliance_overall,
      tier: tierOf(option),
      gated: false,
      extra: true,
      replacedBy: null,
      repick: null,
      recIndex: 0,
      userPick: false,
      scenarioNotes: [],
    });
  }

  // Ratio-priced spares (SP-06: 2-5% of the listed machines' actual extended price).
  for (const row of rows) {
    const cr = row.option.cost_ratio;
    if (!cr?.applies_to || row.optIndex !== 0) continue;
    const base = rows.filter((x) => cr.applies_to.includes(x.id)).reduce((s, x) => add(s, x.ext), ZERO);
    row.unit = r(base.low * cr.low, base.high * cr.high);
    row.ext = row.qty > 0 ? scale(row.unit, row.qty) : ZERO;
    row.priceBasis = `${Math.round(cr.low * 100)}-${Math.round(cr.high * 100)}% of ${cr.applies_to.join(", ")} (live)`;
  }

  // Keep scenario items next to their station.
  rows.sort((a, b) => stations.indexOf(a.station) - stations.indexOf(b.station) || a.index - b.index);

  const totals = { hardware: ZERO, spares: ZERO, services: ZERO, total: ZERO };
  const byStation = new Map(stations.map((s) => [s, ZERO]));
  const byTier = new Map(TIERS.map((t) => [t.key, ZERO]));
  for (const row of rows) {
    totals[row.kind] = add(totals[row.kind], row.ext);
    byStation.set(row.station, add(byStation.get(row.station) ?? ZERO, row.ext));
    byTier.set(row.tier, add(byTier.get(row.tier), row.ext));
  }
  // Parts: what the BOM, Savings and Order plan tabs show. Services (integration) are quoted apart.
  totals.parts = add(totals.hardware, totals.spares);
  totals.total = add(totals.parts, totals.services);

  let servicesEffect = ZERO;
  for (const { option } of chosen) servicesEffect = add(servicesEffect, option.services_effect_usd ?? ZERO);

  return {
    rows,
    stations,
    totals,
    byStation,
    byTier,
    servicesEffect,
    chosen,
    schedule: schedule(data, rows),
    throughput: throughput(data, chosen),
    rfqCount: rows.filter((x) => x.qty > 0 && x.path === "rfq").length,
    boughtCount: rows.filter((x) => x.qty > 0).length,
    fails: rows.filter((x) => x.qty > 0 && x.compliance === "fails"),
  };
}

/** Line ID that critical_path.sets_go_live names ("DN-01 (Tray denester ...)"), or "". */
export const namedSetter = (data) => (data.critical_path.sets_go_live ?? "").split(" ")[0];

/**
 * Critical path for hardware lines. Week 0 is the go-ahead. RFQ items are ordered after the quote round;
 * trial-gated items (robots, grippers, robot cables) after the food trials when trials gate orders; catalog items
 * at week 0. Parts delivered = the last hardware arrival. FAT starts once the last item has arrived and been
 * assembled and engineering is done. Go-live = end of SAT. Lead time is a maximum, not a sum.
 * Per case: `tied` = every line arriving at the last delivery. `setBy` = the one line that sets it: the only
 * tied line, or the line 09 names (critical_path.sets_go_live) when it is among them; null when several
 * lines tie and none is named, so the page says "set by N lines" instead of picking one.
 */
export function schedule(data, rows) {
  const a = data.critical_path.assumptions;
  const cases = {};
  for (const [c, i] of [["low", 0], ["high", 1]]) {
    const items = [];
    for (const row of rows) {
      // Spares are not needed for FAT, so they don't gate the schedule (matches 08's longest chains).
      if (row.qty <= 0 || row.kind !== HARDWARE) continue;
      let order = row.path === "rfq" ? a.rfq_weeks[i] : 0;
      if (row.gated) order = Math.max(order, a.food_trials_weeks[i]);
      const lead = row.lead[c];
      items.push({ id: row.id, row, order, lead, arrives: order + lead, waitReason: row.gated ? "trials" : row.path === "rfq" ? "quote" : "none" });
    }
    const named = namedSetter(data);
    items.sort((x, y) => y.arrives - x.arrives || (y.id === named) - (x.id === named) || x.id.localeCompare(y.id));
    const lastDelivery = items.length ? items[0].arrives : 0;
    const tied = items.filter((it) => it.arrives === lastDelivery);
    const assemblyEnd = lastDelivery + a.assembly_debug_weeks[i];
    const engineeringEnd = a.engineering_weeks[i];
    const fatStart = Math.max(assemblyEnd, engineeringEnd);
    const fatEnd = fatStart + a.fat_weeks[i];
    const shipEnd = fatEnd + a.ship_install_weeks[i];
    const goLive = shipEnd + a.sat_weeks[i];
    for (const it of items) it.float = lastDelivery - it.arrives;
    const setBy = tied.length === 1 || tied[0]?.id === named ? tied[0] : null;
    cases[c] = { items, lastDelivery, assemblyEnd, engineeringEnd, fatStart, fatEnd, shipEnd, goLive, tied, setBy };
  }
  return { ...cases, partsDelivered: r(cases.low.lastDelivery, cases.high.lastDelivery), goLive: r(cases.low.goLive, cases.high.goLive) };
}

export function throughput(data, chosen) {
  const m = data.throughput_model;
  const stations = m.stations.map((s) => ({ ...s }));
  const notes = [];
  for (const { option } of chosen) {
    for (const [key, ov] of Object.entries(option.model_overrides ?? {})) {
      const st = stations.find((s) => s.key === key);
      if (st) Object.assign(st, ov);
    }
    if (!option.is_default && option.throughput?.note) notes.push({ id: option.id, note: option.throughput.note });
  }
  const slowest = stations.reduce((a, b) => (b.work_s > a.work_s ? b : a));
  const step = slowest.work_s + m.belt_move_s;
  const running = 3600 / step;
  const uptime = stations.reduce((p, s) => p * s.uptime, 1);
  const made = running * uptime;
  const good = made * m.good_yield;
  return { step, running, uptime, made, good, target: m.target_good_per_hr, slowest: slowest.key, notes, caveat: m.caveat };
}

export function sumIds(rows, ids) {
  return rows.filter((x) => ids.includes(x.id)).reduce((s, x) => add(s, x.ext), ZERO);
}
