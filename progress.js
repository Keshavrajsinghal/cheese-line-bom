// Purchasing progress: where each bought line stands, and roll-ups for the BOM sections and the Order
// plan step cards. No DOM, so Node can test it (test-progress.mjs).
import { sentKey, sentStatus } from "./order.js";

export const STAGES = { NOT_SENT: "not sent", SENT: "RFQ sent", BACK: "quote back", ORDERED: "ordered", NOT_ORDERED: "not ordered" };

/**
 * Stage of one row, or null if it isn't bought with the current choices.
 * RFQ lines: not sent -> RFQ sent (the plan option's RFQ is in `sent`) -> quote back (`quotesBack` has
 * the line) -> ordered (a quote accepted, `acc`). Catalog lines: not ordered -> ordered (the buyer's
 * own mark in `ordered`, since the page can't see a purchase go through).
 */
export function lineStage(row, { sent = {}, ordered = {}, acc = {}, quotesBack = new Set() } = {}) {
  if (row.qty <= 0) return null;
  if (row.path !== "rfq") return ordered[row.id] !== undefined ? STAGES.ORDERED : STAGES.NOT_ORDERED;
  if (acc[row.id] !== undefined) return STAGES.ORDERED;
  if (quotesBack.has(row.id)) return STAGES.BACK;
  if (sent[sentKey(row.id, row.optIndex)] !== undefined) return STAGES.SENT;
  return STAGES.NOT_SENT;
}

/**
 * Roll-up for one BOM section (its bought rows): RFQ lines sent (or further along) out of all RFQ
 * lines, and lines ordered out of all lines. `started` is false until something is sent or ordered.
 */
export function sectionProgress(rows, ctx) {
  const bought = rows.filter((r) => r.qty > 0);
  const stages = bought.map((r) => [r, lineStage(r, ctx)]);
  const rfq = stages.filter(([r]) => r.path === "rfq");
  const sent = rfq.filter(([, s]) => s !== STAGES.NOT_SENT).length;
  const ordered = stages.filter(([, s]) => s === STAGES.ORDERED).length;
  // Started only by the buyer's own actions: sample quotes back alone don't count.
  const { sent: s = {}, ordered: o = {}, acc = {} } = ctx ?? {};
  const acted = bought.some((r) => s[sentKey(r.id, r.optIndex)] !== undefined || o[r.id] !== undefined || acc[r.id] !== undefined);
  return { rfq: rfq.length, sent, lines: bought.length, ordered, started: acted };
}

/**
 * Progress for the Order plan's three step cards: RFQ vendors with every plan line sent, catalog lines
 * ordered, and quoted lines ordered. Each part's `started` says whether to show it.
 */
export function stepProgress(plan, ctx) {
  const rfqVendors = plan.rfq.groups.filter((g) => sentStatus(g, ctx.sent ?? {}).all).length;
  const anySent = plan.rfq.groups.some((g) => !sentStatus(g, ctx.sent ?? {}).none);
  const lines = (gs) => gs.flatMap((g) => g.lines.map((l) => l.row));
  const catalog = lines(plan.buy.groups);
  const quoted = lines(plan.rfq.groups);
  const catOrdered = catalog.filter((r) => lineStage(r, ctx) === STAGES.ORDERED).length;
  const quotedOrdered = quoted.filter((r) => lineStage(r, ctx) === STAGES.ORDERED).length;
  return {
    send: { done: rfqVendors, total: plan.rfq.groups.length, started: anySent },
    catalog: { done: catOrdered, total: catalog.length, started: catOrdered > 0 },
    quoted: { done: quotedOrdered, total: quoted.length, started: quotedOrdered > 0 },
  };
}
