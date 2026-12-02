// Order plan: who to send each RFQ to, what to buy from a catalog, and the latest week to order.
// No DOM, so Node can test it. Built from compute() output; no prices are changed here.
import { isPart, pickable } from "./model.js";

const r = (lo, hi) => ({ low: lo, high: hi });
const add = (a, b) => r(a.low + b.low, a.high + b.high);

/** Clean "send to / buy from" name for a vendor text, by the rules in overrides.order_vendors. */
export function vendorName(vendor, rules) {
  for (const [pattern, name] of rules ?? []) if (new RegExp(pattern, "i").test(vendor)) return name;
  return vendor.split(/ \(| \+ |, /)[0].trim();
}

/**
 * Latest week to place the order without moving go-live, taking the earlier of the fast and slow
 * schedules. Hardware: order week + its spare time before the last delivery. Spares: arrive by the
 * start of FAT. (Services are not ordered here: see servicesGroup.)
 */
export function orderByWeek(row, res) {
  if (row.kind === "spares") {
    return Math.max(0, Math.min(res.schedule.low.fatStart - row.lead.low, res.schedule.high.fatStart - row.lead.high));
  }
  const weeks = ["low", "high"]
    .map((c) => res.schedule[c].items.find((x) => x.id === row.id))
    .filter(Boolean)
    .map((it) => it.order + it.float);
  return weeks.length ? Math.min(...weeks) : null;
}

/** Spare weeks in the slow case (the figure the BOM's order-first list uses); null if not scheduled. */
export function spareWeeks(row, res) {
  return res.schedule.high.items.find((x) => x.id === row.id)?.float ?? null;
}

/**
 * Group the bought parts into RFQ packets (one per vendor) and catalog orders (one per seller).
 * Services (integration) are left out: they go in one integrator RFQ (servicesGroup).
 * `extras(row)` lets the page attach its own fields (for example the questions to confirm in writing).
 */
export function buildOrderPlan(res, overrides, extras = () => ({})) {
  const rules = overrides.order_vendors?.rules;
  const bought = res.rows.filter((x) => x.qty > 0 && isPart(x));
  const group = (rows) => {
    const map = new Map();
    for (const row of rows) {
      const name = vendorName(row.option.vendor, rules);
      if (!map.has(name)) map.set(name, { key: name, name, lines: [], total: r(0, 0), orderBy: Infinity, spare: Infinity, url: "" });
      const g = map.get(name);
      const orderBy = orderByWeek(row, res);
      const spare = spareWeeks(row, res);
      g.lines.push({ row, orderBy, spare, ...extras(row) });
      g.total = add(g.total, row.ext);
      if (orderBy !== null) g.orderBy = Math.min(g.orderBy, orderBy);
      if (spare !== null) g.spare = Math.min(g.spare, spare);
      g.url ||= row.option.purchase_url ?? "";
    }
    for (const g of map.values()) {
      if (g.orderBy === Infinity) g.orderBy = null;
      if (g.spare === Infinity) g.spare = null;
      g.lines.sort((a, b) => (a.orderBy ?? 99) - (b.orderBy ?? 99) || b.row.ext.high - a.row.ext.high);
    }
    return [...map.values()];
  };
  const sum = (gs) => gs.reduce((s, g) => add(s, g.total), r(0, 0));
  const rfq = group(bought.filter((x) => x.path === "rfq")).sort(
    (a, b) => (a.orderBy ?? 99) - (b.orderBy ?? 99) || b.total.high - a.total.high,
  );
  const buy = group(bought.filter((x) => x.path !== "rfq")).sort((a, b) => b.total.high - a.total.high);
  const count = (gs) => gs.reduce((n, g) => n + g.lines.length, 0);
  return {
    rfq: { groups: rfq, lines: count(rfq), total: sum(rfq) },
    buy: { groups: buy, lines: count(buy), total: sum(buy) },
  };
}

// ---------- sent status, per line and option ----------
// An RFQ is sent for a line's option: the option index says which vendor was asked, so one item can
// have several competing quotes out. `sent` maps "<line>:<option>" -> week sent.

/** Key for an RFQ sent for one line and option: "DN-01:0". */
export const sentKey = (id, idx) => `${id}:${idx}`;
const splitKey = (k) => [k.slice(0, k.lastIndexOf(":")), Number(k.slice(k.lastIndexOf(":") + 1))];

/**
 * Sent RFQs from the URL: "DN-01:0,DN-01:1". `options(id)` is how many options the line has (0 for an
 * unknown line). An old key without an option ("DN-01") means the plan's own option, `planIndex(id)`.
 */
export function parseSent(text, options, planIndex) {
  const out = {};
  for (const part of (text ?? "").split(",").filter(Boolean)) {
    const [id, i] = part.includes(":") ? splitKey(part) : [part, undefined];
    const n = options(id);
    if (!n) continue;
    const idx = i === undefined ? planIndex(id) : i;
    if (Number.isInteger(idx) && idx >= 0 && idx < n) out[sentKey(id, idx)] = 0;
  }
  return out;
}

/** Option indexes a line's RFQ was sent for (the plan's vendor and any competing vendors). */
export const sentOptions = (id, sent) => Object.keys(sent).map(splitKey).filter(([x]) => x === id).map(([, i]) => i);

/**
 * How many of a vendor's lines have been sent an RFQ. Only the plan's own option counts; quotes asked
 * from other vendors for the same lines are `competing`.
 */
export function sentStatus(g, sent) {
  const n = g.lines.filter((l) => sent[sentKey(l.row.id, l.row.optIndex)] !== undefined).length;
  const competing = g.lines.reduce((s, l) => s + sentOptions(l.row.id, sent).filter((i) => i !== l.row.optIndex).length, 0);
  return { sent: n, total: g.lines.length, all: n > 0 && n === g.lines.length, none: n === 0, competing };
}

// ---------- competing quotes: asking other vendors for the same item ----------
const FAIL_WORDS = { food_safe: "food safety", ip67: "IP67", cold: "the cold rating" };
const andList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0] ?? "");

/**
 * Food rules an option fails (rule keys), judged as the page's food-rule chips judge them: a rule fails
 * when any requirement it matches fails. `rules` are the overrides' food rules with a compiled `re`.
 * Services and parts outside the cold room carry none of the rules.
 */
export function ruleFails(option, exposure, rules) {
  if (exposure === "service" || exposure === "outside") return [];
  return rules.filter((rule) => (option.compliance ?? []).some((c) => c.status === "fails" && rule.re.test(c.requirement))).map((rule) => rule.key);
}
/** "Fails IP67 and the cold rating". */
export const failText = (keys) => `Fails ${andList(keys.map((k) => FAIL_WORDS[k] ?? k))}`;

/**
 * Other options of a line the buyer can also ask for a quote: bought by RFQ (catalog options have a
 * list price), not tied to a design choice, and from a different vendor than the plan's. `on` is the
 * default tick: on when the option passes the food rules.
 */
export function altOptions(row, overrides, foodRules) {
  if (row.extra || row.replacedBy) return [];
  const rules = overrides.order_vendors?.rules;
  const plan = vendorName(row.option.vendor, rules);
  return row.line.options.flatMap((o, idx) => {
    const name = vendorName(o.vendor, rules);
    if (idx === row.optIndex || !pickable(row.line, idx) || o.purchase_path !== "rfq" || name === plan) return [];
    const fails = ruleFails(o, row.line.food_exposure, foodRules);
    return [{ idx, option: o, name, fails, on: !fails.length }];
  });
}

const vendorWord = (o) => o.vendor.split(/[ (,]/)[0].toLowerCase();
/** Linked lines (a robot and its software) for one vendor: the linked line's option from the same vendor, if the BOM has one. */
export function linkedOptions(id, idx, rows, pairs = []) {
  const o = rows.find((r) => r.id === id).line.options[idx];
  const out = [];
  for (const pr of pairs) {
    if (!pr.includes(id)) continue;
    for (const x of pr) {
      const other = x !== id && rows.find((r) => r.id === x && r.qty > 0);
      if (!other) continue;
      const j = other.line.options.findIndex((p, k) => pickable(other.line, k) && vendorWord(p) === vendorWord(o));
      if (j >= 0) out.push([x, j]);
    }
  }
  return out;
}

/**
 * One group per competing vendor, from the ticked "<line>:<option>" keys; linked lines come along with
 * that vendor's option. Groups have the order plan's shape, with each row switched to the vendor's own
 * option, so rfqDraft and packetRows build the email and CSV from that option's model and asks.
 */
export function altGroups(keys, rows, overrides, extras = () => ({})) {
  const rules = overrides.order_vendors?.rules;
  const map = new Map();
  const put = (id, idx) => {
    const base = rows.find((r) => r.id === id);
    const o = base.line.options[idx];
    const name = vendorName(o.vendor, rules);
    if (!map.has(name)) map.set(name, { key: name, name, lines: [], url: o.purchase_url ?? "" });
    const g = map.get(name);
    if (g.lines.some((l) => l.row.id === id)) return;
    const row = { ...base, option: o, optIndex: idx, path: o.purchase_path };
    g.lines.push({ row, ...extras(row) });
  };
  for (const k of keys) {
    const [id, idx] = splitKey(k);
    put(id, idx);
    for (const [x, j] of linkedOptions(id, idx, rows, overrides.pick_links?.pairs)) put(x, j);
  }
  for (const g of map.values()) g.lines.sort((a, b) => a.row.index - b.row.index);
  return [...map.values()];
}

/** The lines to tick when one line is requested: itself plus linked lines (pairs) the same vendor supplies. */
export function linkedIds(id, g, pairs = []) {
  const mine = new Set(g.lines.map((l) => l.row.id));
  const ids = new Set([id]);
  for (const pr of pairs) if (pr.includes(id)) for (const x of pr) if (mine.has(x)) ids.add(x);
  return g.lines.map((l) => l.row.id).filter((x) => ids.has(x));
}

/**
 * RFQ email for some of a vendor's lines. `ids`: the ticked lines; `off`: unticked asks ("<line>#<n>");
 * `name(row)`: the part name to print; `quoteWeeks`: how long the vendor has to quote.
 * Each line needs `asks` (requirements to confirm in writing). The email never shows our line IDs:
 * items are numbered 1, 2, 3 and each carries its own "please confirm" line.
 */
export function rfqDraft(g, ids, { off = new Set(), name = (row) => row.line.component, quoteWeeks = 4, hello = g.name, subject, intro, request, showQty = true, modelLabel = "Model" } = {}) {
  const lines = g.lines.filter((l) => ids.includes(l.row.id));
  const asks = lines.flatMap((l) => l.asks.map((x, n) => ({ key: `${l.row.id}#${n}`, id: l.row.id, text: x })));
  const confirm = lines.map((l) => {
    const on = l.asks.filter((_, n) => !off.has(`${l.row.id}#${n}`));
    return on.length ? `   Please confirm in writing for this item: ${on.join("; ")}` : "";
  });
  const items = lines
    .map(({ row }, i) => {
      const o = row.option;
      return [`${i + 1}. ${name(row)}${showQty ? `, qty ${row.qty}` : ""}`, o.model ? `   ${modelLabel}: ${o.model}` : "", o.part_number ? `   Part number: ${o.part_number}` : "", confirm[i]].filter(Boolean).join("\n");
    })
    .join("\n");
  const subj = subject ?? `Request for quotation: ${lines.length} item${lines.length === 1 ? "" : "s"} for an automated cheese plate assembly line`;
  const body = [
    `Hello ${hello},`,
    "",
    `${COLD_ROOM} ${intro ?? "Please quote the items below."}`,
    "",
    "Items",
    items,
    "",
    ...(request ?? ["For each item, please include the unit price, lead time from purchase order, delivery terms, warranty, and how long the quote is valid."]),
    `We would appreciate your quote within ${quoteWeeks} week${quoteWeeks === 1 ? "" : "s"}.`,
    "",
    "Thank you,",
    "[Your name]",
  ].join("\n");
  return { subject: subj, body, asks, confirm };
}
const COLD_ROOM = "We are building an automated line that assembles airline cheese plates. It runs in a cold room at 36-40 F (2-4 C) and is washed down with water and cleaning chemicals.";

// ---------- integration: one RFQ for every services line, sent to several integrators ----------
/** The bought services lines as one group, in the order plan's shape, for the integrator RFQ. */
export function servicesGroup(res, extras = () => ({})) {
  const lines = res.rows.filter((x) => x.qty > 0 && !isPart(x)).map((row) => ({ row, ...extras(row) }));
  return { key: "integration", name: "Integrator", lines, total: lines.reduce((s, l) => add(s, l.row.ext), r(0, 0)), url: "" };
}

/**
 * Integrator RFQ: every services line, one turnkey quote. `hello` is the integrator's name (a placeholder
 * the buyer fills in: the BOM names no integrator). `phases` is the page's schedule ("assembly and debug
 * 4-8 weeks", ...), so integrators quote against the same plan.
 */
export function integrationDraft(g, { hello = "[integrator name]", name = (row) => row.line.component, quoteWeeks = 4, partsBy = "", phases = [] } = {}) {
  return rfqDraft(g, g.lines.map((l) => l.row.id), {
    hello,
    name: (row) => `${name(row)}${row.line.purpose ? `: ${row.line.purpose[0].toLowerCase()}${row.line.purpose.slice(1)}` : ""}`,
    quoteWeeks,
    showQty: false,
    modelLabel: "Scope",
    subject: "Request for quotation: turnkey integration of an automated cheese plate assembly line",
    intro: "We buy the parts ourselves (parts list attached) and are looking for one integrator to engineer, build, test and install the line at a turnkey price. Please quote the scope below.",
    request: [
      partsBy || phases.length ? `Our plan: ${[partsBy ? `parts delivered to your shop by week ${partsBy}` : "", ...phases].filter(Boolean).join(", ")}.` : "",
      "Please price each item and give one turnkey total, with your schedule for each phase, payment terms (we propose payments tied to the factory and site acceptance tests), warranty, and how long the quote is valid.",
    ].filter(Boolean),
  });
}

const CONFIRM = /\n {3}Please confirm in writing for this item: [^\n]*/;
/**
 * Swap only the "please confirm" lines in a body the buyer has edited, item by item (`confirm[i]` is
 * the new line for item i + 1, or "" for none). Everything else the buyer wrote is kept.
 */
export function swapConfirm(body, confirm) {
  return body.replace(/^(\d+)\. [^\n]*(?:\n {3}[^\n]*)*/gm, (block, n) => {
    const base = block.replace(CONFIRM, "");
    const c = confirm[Number(n) - 1];
    return c ? `${base}\n${c}` : base;
  });
}

/** Rows for the packet CSV sent to the vendor: our_ref (our line ID) so replies can be matched back, no budget. */
export function packetRows(g, ids, off = new Set()) {
  const head = ["item", "our_ref", "part", "model", "part_number", "qty", "please_confirm_in_writing"];
  const lines = g.lines.filter((l) => ids.includes(l.row.id));
  return [head, ...lines.map(({ row, asks }, i) => [i + 1, row.id, row.line.display_label || row.line.component, row.option.model, row.option.part_number, row.qty, asks.filter((_, n) => !off.has(`${row.id}#${n}`)).join("; ")])];
}
