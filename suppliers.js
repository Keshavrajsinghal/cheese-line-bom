// Supplier view: the bought parts grouped by vendor (services are quoted apart, on the Integration tab), how much each vendor can slip before go-live moves,
// and lines another vendor already on the order could supply instead. No DOM, so Node can test it.
// Nothing here changes a price or lead time: moves are ordinary picks, scored by rerunning compute().
import { compute, isPart, pickable, recommendedIndex } from "./model.js";
import { vendorName } from "./order.js";

const r = (lo, hi) => ({ low: lo, high: hi });
const add = (a, b) => r(a.low + b.low, a.high + b.high);
const mid = (p) => (p.low + p.high) / 2;
const CASES = [
  ["low", 0],
  ["high", 1],
];

/** A vendor above this share of parts spend is flagged as a dependency. */
export const SHARE_FLAG = 0.4;

/** Order-plan names that stand for several companies, so they are never a move's source or target. */
export const MIXED = new Set(["Robot vendors (KUKA and Yaskawa)", "Each machine's vendor (spare kits)"]);

/** Lines not offered as moves, and why. */
export const HOLD = {
  "LW-11": "Keeps the Siemens controls decision; the alternative is marked not recommended yet.",
};

/**
 * Weeks a row can run late before go-live moves, per case, or null if it is not on the schedule
 * (spares, services). Hardware: its spare time before the last delivery, plus any wait for engineering.
 */
export function rowSlack(row, res) {
  if (row.qty <= 0 || row.kind !== "hardware") return null;
  const out = {};
  for (const [c] of CASES) {
    const s = res.schedule[c];
    const it = s.items.find((x) => x.id === row.id);
    if (!it) return null;
    out[c] = it.float + Math.max(0, s.engineeringEnd - s.assemblyEnd);
  }
  return out;
}

/** Bought parts grouped by vendor, largest spend first, with share of parts spend, slack and dependency facts. */
export function suppliers(res, overrides) {
  const rules = overrides.order_vendors?.rules;
  const bought = res.rows.filter((x) => x.qty > 0 && isPart(x));
  const total = mid(res.totals.parts);
  const map = new Map();
  for (const row of bought) {
    const name = vendorName(row.option.vendor, rules);
    if (!map.has(name)) map.set(name, { name, rows: [], total: r(0, 0), paths: new Set(), slack: null, setBy: null, noBackup: [] });
    const v = map.get(name);
    v.rows.push(row);
    v.total = add(v.total, row.ext);
    v.paths.add(row.path);
    if (!row.alternatives.some((x) => !x.scenario_option && x.compliance_overall !== "fails")) v.noBackup.push(row.id);
    const s = rowSlack(row, res);
    if (!s) continue;
    if (!v.slack) v.slack = { ...s };
    for (const c of ["low", "high"]) v.slack[c] = Math.min(v.slack[c], s[c]);
    // The line with the least slack (slow case first) explains the vendor's figure.
    if (!v.setBy || s.high < v.setBy.s.high || (s.high === v.setBy.s.high && s.low < v.setBy.s.low)) v.setBy = { id: row.id, s };
  }
  const out = [...map.values()].map((v) => ({
    ...v,
    paths: [...v.paths],
    share: mid(v.total) / total,
    flag: mid(v.total) / total > SHARE_FLAG,
  }));
  return out.sort((a, b) => b.share - a.share || a.name.localeCompare(b.name));
}

/** Requirements the current option has in writing that `option` lists but has not confirmed. */
function lostInWriting(row, option) {
  const theirs = new Map((option.compliance ?? []).map((c) => [c.requirement, c.status]));
  return (row.option.compliance ?? []).filter((c) => c.status === "confirmed" && theirs.has(c.requirement) && theirs.get(c.requirement) !== "confirmed").map((c) => c.requirement);
}

/**
 * Lines another vendor already on the order could take, grouped by (to, from) vendor pair. Each move is
 * scored by rerunning compute() with those picks: change in total, go-live, number of vendors, and the
 * new share of the receiving vendor. Only options that pass the food rules and can be picked on their own.
 */
export function moves(data, overrides, sel, picks, res) {
  const rules = overrides.order_vendors?.rules;
  const name = (o) => vendorName(o.vendor, rules);
  const list = suppliers(res, overrides);
  const onOrder = new Set(list.map((v) => v.name));
  const pairs = new Map();
  for (const row of res.rows) {
    if (row.qty <= 0 || !isPart(row) || row.replacedBy || row.extra || HOLD[row.id]) continue;
    const from = name(row.option);
    if (MIXED.has(from)) continue;
    row.line.options.forEach((o, idx) => {
      const to = name(o);
      if (to === from || !onOrder.has(to) || MIXED.has(to) || o.scenario_option || o.compliance_overall === "fails" || !pickable(row.line, idx)) return;
      const key = `${to}|${from}`;
      if (!pairs.has(key)) pairs.set(key, { to, from, lines: [] });
      pairs.get(key).lines.push({ id: row.id, idx, row, option: o, lost: lostInWriting(row, o) });
    });
  }
  return [...pairs.values()]
    .map((m) => scoreMove(data, overrides, sel, picks, res, { ...m, key: `${m.to}|${m.from}` }))
    // Moves that drop a vendor first, then cheapest; moves that push a vendor over SHARE_FLAG last.
    .sort((a, b) => Number(a.dependence) - Number(b.dependence) || Number(b.removes) - Number(a.removes) || mid(a.cost) - mid(b.cost) || b.lines.length - a.lines.length);
}

/**
 * Score a move with only some of its lines (`ids`, default all): the picks to apply, change in total
 * and go-live, vendor count, whether the old vendor leaves the order, and the receiving vendor's share.
 * `conditional`: a moved line loses a requirement that is confirmed in writing today.
 * `dependence`: the receiving vendor ends up over SHARE_FLAG of spend.
 */
export function scoreMove(data, overrides, sel, picks, res, move, ids = move.lines.map((l) => l.id)) {
  const list = suppliers(res, overrides);
  const total = mid(res.totals.parts);
  const lines = move.lines.filter((l) => ids.includes(l.id));
  const p = { ...picks };
  for (const l of lines) {
    if (l.idx === recommendedIndex(l.row.line, overrides)) delete p[l.id];
    else p[l.id] = l.idx;
  }
  const after = compute(data, overrides, sel, p);
  const list2 = suppliers(after, overrides);
  const to2 = list2.find((v) => v.name === move.to);
  const toShare = { before: mid(list.find((v) => v.name === move.to).total) / total, after: to2 ? to2.share : 0 };
  return {
    ...move,
    moving: lines.map((l) => l.id),
    picks: p,
    cost: r(after.totals.parts.low - res.totals.parts.low, after.totals.parts.high - res.totals.parts.high),
    goLive: { before: res.schedule.goLive, after: after.schedule.goLive },
    vendors: { before: list.length, after: list2.length },
    removes: !list2.some((v) => v.name === move.from),
    fromLeft: list2.find((v) => v.name === move.from)?.rows.length ?? 0,
    toShare,
    conditional: lines.some((l) => l.lost.length),
    dependence: toShare.after > SHARE_FLAG,
  };
}

/**
 * A move's lines in blocks that must move together: a robot and its software line (overrides.pick_links)
 * share a block. Each block is the list of its lines, first line first.
 */
export function linkGroups(move, overrides) {
  const pairs = overrides.pick_links?.pairs ?? [];
  const blocks = [];
  const seen = new Set();
  for (const l of move.lines) {
    if (seen.has(l.id)) continue;
    const mates = pairs.filter((pr) => pr.includes(l.id)).flat();
    const block = move.lines.filter((x) => x.id === l.id || mates.includes(x.id));
    for (const x of block) seen.add(x.id);
    blocks.push(block);
  }
  return blocks;
}
