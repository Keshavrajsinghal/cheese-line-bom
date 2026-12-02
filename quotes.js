// Quote comparison for the sample quote replies (sample-quotes.json). No DOM, so Node can test it.
// Prices in the BOM are not changed here: each quote is scored on its own figures, and its go-live is
// found by rerunning compute() on a copy of the data with that quote's lead time.
import { compute } from "./model.js";

const sum = (xs, f) => (xs ?? []).reduce((s, x) => s + f(x), 0);
const mid = (p) => (p.low + p.high) / 2;
/** Answers that meet a requirement: a plain yes, or yes with a paid add-on listed in the quote. */
export const MEETS = new Set(["yes", "conditional"]);

/** Data with one line's lead time for one option fixed to `weeks` (both cases). */
function withLead(data, lineId, optIndex, weeks) {
  const w = { low: weeks, high: weeks };
  return {
    ...data,
    lines: data.lines.map((l) =>
      l.id !== lineId
        ? l
        : { ...l, lead_used_weeks: optIndex === 0 ? w : l.lead_used_weeks, options: l.options.map((o, i) => (i === optIndex ? { ...o, lead_time_weeks: w } : o)) },
    ),
  };
}

/**
 * Score each quote for one sample item.
 * - firm: the quoted price; required: paid add-ons the quote says are needed to meet a requirement;
 * - budgetary: parts the vendor priced only as a budget range; excluded: costs the quote leaves out (our estimate);
 * - credit: budget of other BOM lines this quote makes unnecessary (midpoint of the line's range);
 * - comparable: firm + required + budgetary + excluded - credit, as a range when anything is budgetary;
 * - goLive: the page's go-live with this vendor at its quoted lead time plus transit.
 * `picks` should leave out this line, so every quote is compared against the same plan.
 */
export function scoreQuotes(data, overrides, sel, picks, item, requirements) {
  const base = compute(data, overrides, sel, picks);
  return item.quotes.map((q) => {
    const firm = sum(q.items, (x) => x.usd);
    const required = sum(q.required_options, (x) => x.usd);
    const budgetary = { low: sum(q.budgetary, (x) => x.low), high: sum(q.budgetary, (x) => x.high) };
    const excluded = sum(q.excluded, (x) => x.usd);
    const credits = (q.credits ?? []).map((c) => {
      const row = base.rows.find((r) => r.id === c.line);
      return { ...c, usd: row && row.qty > 0 ? mid(row.ext) : 0 };
    });
    const credit = sum(credits, (c) => c.usd);
    const fixed = firm + required + excluded - credit;
    const comparable = { low: fixed + budgetary.low, high: fixed + budgetary.high };
    const lead = q.lead_weeks + (q.transit_weeks ?? 0);
    const res = compute(withLead(data, item.line, q.option, lead), overrides, sel, { ...picks, [item.line]: q.option });
    const unmet = requirements.filter((r) => !MEETS.has(q.answers[r.key]?.status ?? "silent"));
    return {
      quote: q,
      firm,
      required,
      budgetary,
      excluded,
      credits,
      credit,
      comparable,
      orderValue: firm + required,
      lead,
      goLive: res.schedule.goLive,
      unmet,
      isFirm: !(q.budgetary ?? []).length,
      eligible: !unmet.length && !(q.budgetary ?? []).length,
    };
  });
}

/**
 * Suggested quote: among firm quotes that meet every requirement, the lowest comparable total, then the
 * earliest go-live. Returns the index into `scores`, or -1 when no quote qualifies.
 */
export function suggest(scores) {
  let best = -1;
  scores.forEach((s, i) => {
    if (!s.eligible) return;
    const b = scores[best];
    if (!b || s.comparable.high < b.comparable.high || (s.comparable.high === b.comparable.high && s.goLive.high < b.goLive.high)) best = i;
  });
  return best;
}
