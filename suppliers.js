// Supplier view: the bought parts grouped by vendor (services are quoted apart and are not on the page), and how
// much each vendor can slip before go-live moves. Used by the Order plan and the BOM's alternatives table.
// No DOM, so Node can test it.
import { isPart } from "./model.js";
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

/** Order-plan names that stand for several companies (not one vendor). */
export const MIXED = new Set(["Robot vendors (KUKA and Yaskawa)", "Each machine's vendor (spare kits)"]);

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

/**
 * A vendor sets go-live when it has no spare weeks in both the fast and the slow schedule. The slow case
 * gives every quoted line the same 10-week lead, so a zero there alone ties most RFQ vendors and means little.
 */
export const setsGoLive = (v) => !!v?.slack && v.slack.low === 0 && v.slack.high === 0;
/** The same rule for one line: it arrives with the last delivery in both schedules. */
export const lineSetsGoLive = (id, res) => CASES.every(([c]) => res.schedule[c].items.find((x) => x.id === id)?.float === 0);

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
