// Bill of materials, order plan, supplier, sample quote and integration views. All arithmetic comes from model.js,
// order.js, suppliers.js, quotes.js and coverage.js (the BOM's diagram map); this file only renders.
import { applyCorrections, compute, costKind, defaultSelection, isPart, pickable, recommendedIndex, TIERS, tierOf } from "./model.js";
import { altGroups, altOptions, buildOrderPlan, failText, integrationDraft, linkedIds, linkedOptions, packetRows, parseSent, rfqDraft, sentKey, sentOptions, sentStatus, servicesGroup, swapConfirm, vendorName } from "./order.js";
import { lineStage, sectionProgress, stepProgress, STAGES } from "./progress.js";
import { scrubData } from "./wording.js";
import { MEETS, scoreQuotes, suggest } from "./quotes.js";
import { linkGroups, MIXED, moves, scoreMove, suppliers } from "./suppliers.js";
import { boxIds, buildCoverage, shortName } from "./coverage.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const link = (url, text, title = "") =>
  url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"${title ? ` title="${esc(title)}"` : ""}>${esc(text)}</a>` : "";

// ---------- formatting ----------
function money(v) {
  const a = Math.abs(v);
  if (a >= 1e6) return `$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `$${Math.round(a / 1e3)}k`;
  if (a >= 1e3) return `$${(a / 1e3).toFixed(1)}k`;
  return `$${Math.round(a).toLocaleString("en-US")}`;
}
function range(x) {
  const lo = Math.abs(x.low);
  const hi = Math.abs(x.high);
  if (Math.round(lo) === Math.round(hi)) return money(lo);
  const a = Math.max(lo, hi);
  if (a >= 1e6) return `$${(lo / 1e6).toFixed(2)}M-${(hi / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `$${Math.round(lo / 1e3)}-${Math.round(hi / 1e3)}k`;
  if (a >= 1e3) return `$${(lo / 1e3).toFixed(1)}-${(hi / 1e3).toFixed(1)}k`;
  return `$${Math.round(lo).toLocaleString("en-US")}-${Math.round(hi).toLocaleString("en-US")}`;
}
/** Change in a range total; {low, high} are the changes to the low and high totals. */
function delta(d) {
  const lo = Math.min(d.low, d.high);
  const hi = Math.max(d.low, d.high);
  if (Math.abs(lo) < 0.5 && Math.abs(hi) < 0.5) return "no cost change";
  if (lo >= 0) return `+${range({ low: lo, high: hi })}`;
  if (hi <= 0) return `−${range({ low: -hi, high: -lo })}`;
  return `−${money(lo)} to +${money(hi)}`;
}
const weeks = (w) => (w.low === w.high ? `${w.low} wk` : `${w.low}-${w.high} wk`);
const add = (a, b) => ({ low: a.low + b.low, high: a.high + b.high });
const sub = (a, b) => ({ low: a.low - b.low, high: a.high - b.high });
const equipment = (res) => res.totals.parts;

const PATH_LABEL = { rfq: "RFQ", distributor: "Distributor", buy_online: "Buy online" };
const PATH_HINT = {
  rfq: "No public price: send a request for quotation (RFQ) to the vendor",
  distributor: "Order from a distributor",
  buy_online: "Order online at the listed price",
};

// ---------- state ----------
let DATA;
let OVR;
let BASE;
let RES;
let RULES;
let DECISIONS;
let PLAN; // order plan for the current selection (order.js), parts only
let INTEG; // the services lines as one group, for the integrator RFQ (order.js servicesGroup)
let SQ; // sample quote replies (sample-quotes.json)
let COV_CFG; // diagram boxes for the BOM's diagram map (coverage.json)
// quote: line whose quotes are open in the side panel; acc / rej: accepted and rejected quote indexes per line;
// cf: the counter-offer being drafted.
// ordOpen: Order plan rows opened ("rfq:<vendor>" / "buy:<seller>"); sent: RFQs sent per line and option ("DN-01:0" -> week);
// rfq*: the Send RFQ panel (vendor, ticked lines, unticked asks, the buyer's To / subject / body edits, a note);
// fvCat: the "Small catalog buys" group on the Fewer vendors tab is open; lastMove: the last applied move;
// move: the suggested move open in the side panel; mvOff: its lines the reader unticked.
// Competing quotes: rfqMode "plan" (from the Order plan or a BOM row) or "item" (from the alternatives table);
// rfqAlso: ticked "<line>:<option>" alternatives to also ask; rfqStep: email shown; rfqEdits: per-vendor To /
// subject / body edits; rfqDone: vendors emailed from this panel; altReq: option indexes ticked in the
// alternatives table for line altReqFor.
// only: BOM filtered to a diagram box key or one line ID.
// Integration tab: integN integrators to ask (2 or 3); integSent: which of them were emailed (0-based).
const state = { integN: 3, integSent: new Set(), sel: {}, picks: {}, q: "", sort: "", expanded: new Set(), view: "bom", quote: null, acc: {}, rej: {}, cf: null, ordOpen: new Set(), sent: {}, ordered: {}, notes: false, rfq: null, rfqLines: new Set(), rfqOff: new Set(), rfqTo: "", rfqSubject: null, rfqBody: null, rfqNote: "", rfqAskOpen: false, rfqItemsOpen: false, rfqMode: null, rfqAlso: new Set(), rfqStep: 0, rfqEdits: {}, rfqDone: new Set(), altReq: new Set(), altReqFor: null, fvCat: false, lastMove: null, alt: null, altHide: false, altMore: false, move: null, mvOff: new Set(), only: "", mapOpen: true };

// ---------- food rules ----------
// Small inline icons (stroke uses the chip's text colour).
const svg = (d) => `<svg class="ic" viewBox="0 0 12 12" aria-hidden="true">${d}</svg>`;
// `text` is used in tooltips and the CSV.
const STATUS = {
  confirmed: { cls: "ok", icon: svg('<path d="M2.5 6.3l2.3 2.3 4.7-5"/>'), text: "confirmed in writing" },
  vendor_must_confirm: { cls: "c", icon: svg('<circle cx="6" cy="6" r="3.6"/>'), text: "vendor must confirm" },
  not_checked: { cls: "n", icon: svg('<path d="M3 6h6"/>'), text: "not stated by the vendor yet" },
  fails: { cls: "f", icon: svg('<path d="M3 3l6 6M9 3l-6 6"/>'), text: "fails" },
};
const WORST = ["confirmed", "vendor_must_confirm", "fails"];

/** The brief's rules that apply to this option, each with its status and matched requirements. */
function foodRules(option, exposure) {
  // Services and parts in the heated space outside the cold room carry none of the three food rules.
  if (exposure === "service" || exposure === "outside") return [];
  const out = [];
  for (const rule of RULES) {
    const reqs = (option.compliance ?? []).filter((c) => rule.re.test(c.requirement));
    if (!reqs.length) {
      if (exposure === "food_contact") out.push({ rule, status: "not_checked", reqs });
      continue;
    }
    const status = reqs.reduce((w, c) => (WORST.indexOf(c.status) > WORST.indexOf(w) ? c.status : w), "confirmed");
    out.push({ rule, status, reqs });
  }
  return out;
}
/** Food-rule chips. With `evidence`, the tooltip lists each matched requirement and the vendor's words. */
const ruleChips = (rules, evidence = false) =>
  rules
    .map(({ rule, status, reqs }) => {
      const s = STATUS[status];
      const tip = evidence && reqs.length ? reqs.map((c) => `${STATUS[c.status].text}: ${c.requirement}. ${c.evidence}`).join("\n\n") : `${rule.hint}: ${s.text}`;
      return `<span class="rule ${s.cls}" title="${esc(tip)}">${s.icon}${esc(rule.label)}</span>`;
    })
    .join("");

// ---------- load ----------
async function load() {
  const get = (f) =>
    // no-cache: always ask the server whether the file changed, so an edited overrides.json shows up on reload.
    fetch(f, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
      return r.json();
    });
  const [data, ovr, sq, cov] = await Promise.all([get("data.json"), get("overrides.json"), get("sample-quotes.json"), get("coverage.json")]);
  OVR = ovr;
  SQ = sq;
  COV_CFG = cov;
  DATA = scrubData(applyCorrections(data, ovr)); // reader-facing wording, see wording.js
  RULES = ovr.food_rules.rules.map((r) => ({ ...r, re: new RegExp(r.pattern, "i") }));
  // Each scenario becomes a choice on the BOM line it mainly changes (the first line it lists).
  DECISIONS = DATA.scenarios.map((s) => {
    const def = s.options.find((o) => o.id === s.default);
    const anchor = def.bom_changes[0].id;
    const touched = new Set();
    for (const o of s.options) {
      for (const b of o.bom_changes ?? []) touched.add(b.id);
      for (const q of o.qty_deltas ?? []) touched.add(q.id);
      for (const p of o.price_overrides ?? []) touched.add(p.id);
    }
    for (const item of DATA.scenario_items ?? []) if (s.options.some((o) => o.id === item.scenario_option)) touched.add(item.id);
    touched.delete(anchor);
    return { s, anchor, label: ovr.decision_labels?.[s.id] ?? s.question, others: [...touched] };
  });
  const def = defaultSelection(DATA);
  BASE = compute(DATA, OVR, def);
  state.sel = { ...def, ...readHash() };
  state.picks = readPicks();
  state.view = readView();
  readQuoteState();
  readCoverState();
  $("#foot").innerHTML = `Parts only. Integration services (engineering, FAT, install, SAT, training, food trials) are quoted separately: see the <button type="button" class="link" data-view="integration">Integration</button> tab. Prices are budget ranges in USD for the full quantity, not quotes. Lead time runs from order to delivery. ${PRICE_LEGEND} ${LEAD_LEGEND} Research checked ${esc(DATA.meta.date)}.`;
  bind();
  render();
}

// The URL hash keeps the view, the changed choices and the quote decisions, e.g.
// #view=quotes&sc=SC-03-B&quote=DN-01&acc=DN-01:0, so a link reopens them.
const hashParams = () => new URLSearchParams(location.hash.slice(1));
const VIEWS = ["bom", "order", "suppliers", "quotes", "integration"];
const readView = () => (VIEWS.includes(hashParams().get("view")) ? hashParams().get("view") : "bom");
/** BOM filter: only=grapes (a diagram box), only=off (not on the diagram) or only=GR-08 (one line). */
function readCoverState() {
  const h = hashParams();
  const isBox = (k) => COV_CFG.boxes.some((b) => b.key === k);
  const only = h.get("only") ?? "";
  const isPartLine = (id) => DATA.lines.some((l) => l.id === id && costKind(l.station) !== "services");
  state.only = isBox(only) || only === OFF_KEY || isPartLine(only) || DATA.scenario_items.some((s) => s.id === only) ? only : "";
}
/** Open side panel, accepted and rejected quotes: quote=DN-01, acc=DN-01:0, rej=DN-01:1.2 */
function readQuoteState() {
  const h = hashParams();
  const item = (id) => SQ.items.find((x) => x.line === id);
  const valid = (id, i) => !!item(id) && Number.isInteger(i) && i >= 0 && i < item(id).quotes.length;
  state.quote = item(h.get("quote")) ? h.get("quote") : null;
  state.notes = h.get("notes") === "1"; // "How this was made" panel
  state.alt = !state.quote && DATA.lines.some((l) => l.id === h.get("alt")) ? h.get("alt") : null;
  state.move = !state.quote && !state.alt ? h.get("move") : null; // checked against the moves on screen when drawn
  // RFQs sent per line and option: sent=DN-01:0,DN-01:1 (all at week 0). An old key without an option
  // (sent=DN-01) means the plan's own option.
  const optionsOf = (id) => (DATA.lines.find((l) => l.id === id) ?? (DATA.scenario_items ?? []).find((x) => x.id === id))?.options.length ?? 0;
  let res0;
  const planIndex = (id) => (res0 ??= compute(DATA, OVR, state.sel, state.picks)).rows.find((r) => r.id === id)?.optIndex ?? 0;
  state.sent = parseSent(h.get("sent"), optionsOf, planIndex);
  // Integrators emailed from the Integration tab: isent=0.1 (first and second), out of in=2 or 3.
  state.integN = h.get("in") === "2" ? 2 : 3;
  state.integSent = new Set((h.get("isent") ?? "").split(".").filter((x) => /^[0-2]$/.test(x)).map(Number).filter((i) => i < state.integN));
  // Catalog lines the buyer marked ordered: ordered=LW-04,LW-17 (all at week 0).
  state.ordered = Object.fromEntries((h.get("ordered") ?? "").split(",").filter((id) => optionsOf(id) > 0).map((id) => [id, 0]));
  state.acc = {};
  state.rej = {};
  for (const part of (h.get("acc") ?? "").split(",")) {
    const [id, i] = part.split(":");
    if (valid(id, Number(i))) state.acc[id] = Number(i);
  }
  for (const part of (h.get("rej") ?? "").split(",")) {
    const [id, list] = part.split(":");
    const idx = (list ?? "").split(".").map(Number).filter((i) => valid(id, i) && state.acc[id] !== i);
    if (idx.length) state.rej[id] = idx;
  }
  // A link without progress falls back to what this browser saved last (the hash wins when present).
  if (!["sent", "ordered", "acc", "rej"].some((k) => h.has(k))) loadProgress(valid, optionsOf);
}

// ---------- progress kept in this browser too (sent, ordered, accepted and rejected quotes) ----------
const PROGRESS_KEY = "cheese-line-progress";
function saveProgress() {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ sent: state.sent, ordered: state.ordered, acc: state.acc, rej: state.rej }));
  } catch {
    // private mode or storage off: the URL still carries the progress
  }
}
function loadProgress(valid, optionsOf) {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "null");
  } catch {
    return;
  }
  if (!saved) return;
  const known = (k) => optionsOf(k.slice(0, k.lastIndexOf(":"))) > 0;
  state.sent = Object.fromEntries(Object.keys(saved.sent ?? {}).filter(known).map((k) => [k, 0]));
  state.ordered = Object.fromEntries(Object.keys(saved.ordered ?? {}).filter((id) => optionsOf(id) > 0).map((id) => [id, 0]));
  state.acc = Object.fromEntries(Object.entries(saved.acc ?? {}).filter(([id, i]) => valid(id, i)));
  state.rej = Object.fromEntries(Object.entries(saved.rej ?? {}).map(([id, l]) => [id, (l ?? []).filter((i) => valid(id, i))]).filter(([, l]) => l.length));
}
/** What the progress helpers need: sent RFQs, catalog marks, accepted quotes and lines with quotes back. */
const progCtx = () => ({ sent: state.sent, ordered: state.ordered, acc: state.acc, quotesBack: new Set(SQ.items.map((x) => x.line)) });
function readHash() {
  const sc = hashParams().get("sc");
  if (!sc) return {};
  const out = {};
  for (const id of sc.split(",")) {
    const sc = DATA.scenarios.find((s) => s.options.some((o) => o.id === id));
    if (sc) out[sc.id] = id;
  }
  return out;
}
/** Reader's picks from the hash, e.g. pick=DN-01:1,GR-01:0 (line ID : option index). */
function readPicks() {
  const out = {};
  for (const part of (hashParams().get("pick") ?? "").split(",")) {
    const [id, i] = part.split(":");
    const line = DATA.lines.find((l) => l.id === id);
    if (line && pickable(line, Number(i)) && Number(i) !== recommendedIndex(line, OVR)) out[id] = Number(i);
  }
  return out;
}
const vendorKey = (o) => o.vendor.split(/[ (,]/)[0].toLowerCase();
/** Pick an option for a line; a robot's software line follows it when the BOM has the same vendor. */
function setPick(id, idx) {
  applyPick(state.picks, id, idx);
}
/** setPick on any picks object (used to preview a pick without making it). Returns `picks`. */
function applyPick(picks, id, idx) {
  const set = (line, i) => {
    if (i === recommendedIndex(line, OVR)) delete picks[line.id];
    else picks[line.id] = i;
  };
  const line = DATA.lines.find((l) => l.id === id);
  set(line, idx);
  for (const [a, b] of OVR.pick_links?.pairs ?? []) {
    if (a !== id) continue;
    const other = DATA.lines.find((l) => l.id === b);
    const j = other.options.findIndex((o, k) => pickable(other, k) && vendorKey(o) === vendorKey(line.options[idx]));
    if (j >= 0) set(other, j);
  }
  return picks;
}

function writeHash() {
  const changed = DATA.scenarios.filter((s) => state.sel[s.id] !== s.default).map((s) => state.sel[s.id]);
  const picks = Object.entries(state.picks).map(([id, i]) => `${id}:${i}`);
  const acc = Object.entries(state.acc).map(([id, i]) => `${id}:${i}`);
  const rej = Object.entries(state.rej).filter(([, l]) => l.length).map(([id, l]) => `${id}:${l.join(".")}`);
  const parts = [
    state.view !== "bom" ? `view=${state.view}` : "",
    changed.length ? `sc=${changed.join(",")}` : "",
    picks.length ? `pick=${picks.join(",")}` : "",
    state.quote ? `quote=${state.quote}` : "",
    state.notes ? "notes=1" : "",
    state.alt ? `alt=${state.alt}` : "",
    state.move ? `move=${encodeURIComponent(state.move)}` : "",
    Object.keys(state.sent).length ? `sent=${Object.keys(state.sent).join(",")}` : "",
    Object.keys(state.ordered).length ? `ordered=${Object.keys(state.ordered).join(",")}` : "",
    acc.length ? `acc=${acc.join(",")}` : "",
    rej.length ? `rej=${rej.join(",")}` : "",
    state.only ? `only=${state.only}` : "",
    state.integN !== 3 ? `in=${state.integN}` : "",
    state.integSent.size ? `isent=${[...state.integSent].sort().join(".")}` : "",
  ].filter(Boolean);
  history.replaceState(null, "", parts.length ? `#${parts.join("&")}` : location.pathname + location.search);
  saveProgress();
}

// ---------- events ----------
function bind() {
  document.addEventListener("click", (e) => {
    if (e.target.classList.contains("dr-back")) return closeQuote();
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.notes !== undefined) {
      state.quote = null;
      state.alt = null;
      state.move = null;
      state.rfq = null;
      state.rfqMode = null;
      state.notes = true;
      opener = t;
      writeHash();
      renderDrawer();
      $("#drawer [data-qclose]")?.focus();
    } else if (t.dataset.more !== undefined) {
      const n = t.closest(".bx-n");
      n.classList.toggle("full");
      t.textContent = n.classList.contains("full") ? "less" : "more";
    } else if (t.dataset.alt) {
      openAlt(t.dataset.alt, t);
    } else if (t.dataset.altmore !== undefined) {
      state.altMore = !state.altMore;
      renderDrawer();
    } else if (t.dataset.quote) {
      state.alt = null;
      if (state.view !== "quotes") {
        state.view = "quotes";
        renderView();
      }
      openQuote(t.dataset.quote, t);
    } else if (t.dataset.qclose !== undefined) {
      closeQuote();
    } else if (t.dataset.qaccept) {
      acceptQuote(Number(t.dataset.qaccept));
    } else if (t.dataset.qundo !== undefined) {
      undoAccept();
    } else if (t.dataset.qreject) {
      const id = state.quote;
      state.rej[id] = [...new Set([...(state.rej[id] ?? []), Number(t.dataset.qreject)])].sort();
      if (state.cf?.i === Number(t.dataset.qreject)) state.cf = null;
      writeHash();
      renderDrawer();
    } else if (t.dataset.qunrej) {
      state.rej[state.quote] = (state.rej[state.quote] ?? []).filter((i) => i !== Number(t.dataset.qunrej));
      writeHash();
      renderDrawer();
    } else if (t.dataset.qcounter) {
      startCounter(Number(t.dataset.qcounter));
    } else if (t.dataset.cfclose !== undefined) {
      state.cf = null;
      renderDrawer();
    } else if (t.dataset.qcopy !== undefined) {
      copyText(t, counterText());
    } else if (t.dataset.print !== undefined) {
      document.body.classList.add("print-po");
      window.print();
    } else if (t.dataset.opt) {
      state.sel[t.dataset.sc] = t.dataset.opt;
      writeHash();
      render();
    } else if (t.dataset.toggle) {
      const id = t.dataset.toggle;
      if (state.expanded.has(id)) state.expanded.delete(id);
      else state.expanded.add(id);
      renderTable();
    } else if (t.dataset.pick) {
      setPick(t.dataset.pick, Number(t.dataset.idx));
      writeHash();
      render();
    } else if (t.dataset.ordopen) {
      const k = t.dataset.ordopen;
      if (state.ordOpen.has(k)) state.ordOpen.delete(k);
      else state.ordOpen.add(k);
      renderOrder();
    } else if (t.dataset.jump) {
      const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      $(`#${t.dataset.jump}`)?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    } else if (t.dataset.fvcat !== undefined) {
      state.fvCat = !state.fvCat;
      renderSuppliers();
    } else if (t.dataset.rfqopen) {
      openRfq(t.dataset.rfqopen, t, null, true);
    } else if (t.dataset.integn) {
      state.integN = Number(t.dataset.integn);
      state.integSent = new Set([...state.integSent].filter((i) => i < state.integN));
      writeHash();
      renderIntegration();
    } else if (t.dataset.integrfq !== undefined) {
      openIntegRfq(t);
    } else if (t.dataset.integparts !== undefined) {
      exportPartsList();
    } else if (t.dataset.rfqstep) {
      state.rfqStep = Number(t.dataset.rfqstep);
      state.rfqNote = "";
      renderDrawer();
    } else if (t.dataset.altreqgo !== undefined) {
      openItemRfq(state.alt, t);
    } else if (t.dataset.altsend !== undefined) {
      sendAlt(t);
    } else if (t.dataset.altcopy !== undefined) {
      const { g } = curStep();
      copyText(t, `Subject: ${altSubject(g)}\n\n${altBody(g)}`);
    } else if (t.dataset.altcsv !== undefined) {
      const { g } = curStep();
      download(packetRows(g, g.lines.map((l) => l.row.id)), `${slug(g.name)}-rfq.csv`);
    } else if (t.dataset.rfqline) {
      const g = rfqGroupOf(t.dataset.rfqline);
      openRfq(g.key, t, linkedIds(t.dataset.rfqline, g, OVR.pick_links?.pairs));
    } else if (t.dataset.rfqaddall !== undefined) {
      state.rfqLines = new Set(rfqGroup().lines.map((l) => l.row.id));
      state.rfqSubject = null; // the draft is rebuilt for the full set of lines
      state.rfqBody = null;
      renderDrawer();
    } else if (t.dataset.markord) {
      const id = t.dataset.markord;
      if (state.ordered[id] !== undefined) delete state.ordered[id];
      else state.ordered[id] = 0;
      writeHash();
      render();
    } else if (t.dataset.buy) {
      const o = RES.rows.find((x) => x.id === t.dataset.buy).option;
      window.__lastBuy = o.purchase_url; // read by automated checks
      window.open(o.purchase_url, "_blank", "noopener");
      if (o.part_number) copyText(t, o.part_number).then((ok) => ok && (t.textContent = "Part number copied"));
    } else if (t.dataset.po) {
      state.view = "quotes";
      renderView();
      openQuote(t.dataset.po, t);
      $("#po")?.scrollIntoView({ block: "start" });
    } else if (t.dataset.rfqcopy !== undefined) {
      const g = rfqGroup();
      copyText(t, `Subject: ${state.rfqSubject ?? rfqDraftFor(g).subject}\n\n${rfqBody(g)}`);
    } else if (t.dataset.rfqsend !== undefined) {
      sendRfq(t);
    } else if (t.dataset.mvopen) {
      state.quote = null;
      state.alt = null;
      state.move = SUP_MOVES[Number(t.dataset.mvopen)].key;
      state.mvOff = new Set();
      opener = t;
      writeHash();
      renderDrawer();
      $("#drawer [data-qclose]")?.focus();
    } else if (t.dataset.mvapply !== undefined) {
      applyMove();
    } else if (t.dataset.moveundo !== undefined) {
      state.picks = state.lastMove.prev;
      state.lastMove = null;
      writeHash();
      render();
    } else if (t.dataset.only) {
      state.only = t.dataset.only;
      state.view = "bom";
      state.q = "";
      $("#q").value = "";
      if (!COV_CFG.boxes.some((b) => b.key === state.only)) state.expanded.add(state.only);
      writeHash();
      renderView();
      window.scrollTo({ top: 0 });
    } else if (t.dataset.bmap) {
      state.only = state.only === t.dataset.bmap ? "" : t.dataset.bmap;
      writeHash();
      renderTable();
    } else if (t.dataset.bmtoggle !== undefined) {
      state.mapOpen = !state.mapOpen;
      renderTable();
    } else if (t.dataset.action === "only-clear") {
      state.only = "";
      writeHash();
      renderTable();
    } else if (t.dataset.view) {
      state.view = t.dataset.view;
      state.only = "";
      state.lastMove = null;
      if (state.view !== "quotes") state.quote = null;
      state.alt = null;
      state.move = null;
      state.rfq = null;
      state.rfqMode = null;
      writeHash();
      renderView();
      renderDrawer();
      window.scrollTo({ top: 0 });
    } else if (t.dataset.pcsv) {
      const [kind, ...rest] = t.dataset.pcsv.split(":");
      const g = PLAN[kind === "buy" ? "buy" : "rfq"].groups.find((x) => x.key === rest.join(":")); // kind: rfq, rfqsel or buy
      if (kind === "buy") exportOrderCsv([g], `${slug(g.name)}-order.csv`);
      else download(packetRows(g, kind === "rfqsel" ? [...state.rfqLines] : g.lines.map((l) => l.row.id), kind === "rfqsel" ? state.rfqOff : new Set()), `${slug(g.name)}-rfq.csv`);
    } else if (t.dataset.action === "csv") {
      if (state.view === "order") exportOrderCsv([...PLAN.rfq.groups, ...PLAN.buy.groups], "cheese-line-order-plan.csv");
      else if (state.view === "quotes") exportQuotesCsv();
      else if (state.view === "suppliers") exportSuppliersCsv();
      else if (state.view === "integration") exportIntegrationCsv();
      else exportCsv();
    } else if (t.dataset.action === "reset") {
      state.sel = defaultSelection(DATA);
      state.picks = {};
      state.acc = {};
      state.rej = {};
      state.cf = null;
      state.lastMove = null;
      state.sent = {};
      state.ordered = {};
      state.integSent = new Set();
      writeHash();
      render();
    }
  });
  $("#sort").addEventListener("change", (e) => {
    state.sort = e.target.value;
    renderTable();
  });
  $("#q").addEventListener("input", (e) => {
    state.q = e.target.value.trim().toLowerCase();
    renderTable();
  });
  window.addEventListener("hashchange", () => {
    state.sel = { ...defaultSelection(DATA), ...readHash() };
    state.picks = readPicks();
    state.view = readView();
    readQuoteState();
    readCoverState();
    render();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (state.notes || state.quote || state.alt || state.move || state.rfq || state.rfqMode)) closeQuote();
  });
  // Counter-offer form: update the draft email in place, so typing keeps focus.
  const onForm = (e) => {
    const el = e.target;
    if (!state.cf || !el.closest?.(".cf")) return;
    if (el.dataset.cfask) state.cf.asks[el.dataset.cfask] = el.checked;
    else if (el.name === "price" || el.name === "lead") state.cf[el.name] = Number(el.value) || 0;
    else if (el.name === "pay") state.cf.pay = el.value;
    else return;
    $("#cf-text").value = counterText();
  };
  document.addEventListener("input", onForm);
  document.addEventListener("change", onForm);
  // Send RFQ panel: keep what the buyer types (no redraw, so focus stays); asks redraw the body.
  document.addEventListener("input", (e) => {
    const n = e.target.name;
    if (!state.rfq || !["rfqto", "rfqsubj", "rfqbody"].includes(n)) return;
    if (n === "rfqto") state.rfqTo = e.target.value;
    else if (n === "rfqsubj") state.rfqSubject = e.target.value;
    else state.rfqBody = e.target.value;
  });
  // Send RFQ panel items: tick or untick a line (and its linked lines); the draft is rebuilt.
  document.addEventListener("change", (e) => {
    const id = e.target.dataset?.rfqitem;
    if (!id) return;
    const g = rfqGroup();
    for (const x of linkedIds(id, g, OVR.pick_links?.pairs)) {
      if (e.target.checked) state.rfqLines.add(x);
      else state.rfqLines.delete(x);
    }
    state.rfqNote = state.rfqBody !== null ? "Draft rebuilt for the ticked items." : "";
    state.rfqSubject = null;
    state.rfqBody = null;
    state.rfqItemsOpen = true;
    renderDrawer();
  });
  document.addEventListener("change", (e) => {
    const k = e.target.dataset?.rfqask;
    if (!k) return;
    if (e.target.checked) state.rfqOff.delete(k);
    else state.rfqOff.add(k);
    if (state.rfqBody !== null) state.rfqBody = rfqBody(rfqGroup());
    renderDrawer();
  });
  document.addEventListener("toggle", (e) => {
    if (e.target.classList?.contains("rf-asks")) state.rfqAskOpen = e.target.open;
    if (e.target.classList?.contains("rf-items")) state.rfqItemsOpen = e.target.open;
  }, true);
  // Send RFQ panel: tick or untick a competing vendor under an item ("Also ask"); its linked line follows.
  document.addEventListener("change", (e) => {
    const k = e.target.dataset?.rfqalso;
    if (!k) return;
    const [id, idx] = [k.slice(0, k.lastIndexOf(":")), Number(k.slice(k.lastIndexOf(":") + 1))];
    for (const x of [k, ...linkedOptions(id, idx, RES.rows, OVR.pick_links?.pairs).map(([a, j]) => sentKey(a, j))]) {
      if (e.target.checked) state.rfqAlso.add(x);
      else state.rfqAlso.delete(x);
    }
    state.rfqItemsOpen = true;
    renderDrawer();
  });
  // A competing vendor's email: keep what the buyer types.
  document.addEventListener("input", (e) => {
    const n = e.target.name;
    if (!state.rfqMode || !["altto", "altsubj", "altbody"].includes(n)) return;
    const ed = (state.rfqEdits[curStep().g.name] ??= {});
    ed[{ altto: "to", altsubj: "subject", altbody: "body" }[n]] = e.target.value;
  });
  // Alternatives table: tick the vendors to request a quote from.
  document.addEventListener("change", (e) => {
    const i = e.target.dataset?.altreq;
    if (i === undefined) return;
    if (e.target.checked) state.altReq.add(Number(i));
    else state.altReq.delete(Number(i));
    renderDrawer();
  });
  // Alternatives panel: hide rows where every option matches.
  document.addEventListener("change", (e) => {
    if (e.target.dataset?.althide === undefined) return;
    state.altHide = e.target.checked;
    renderDrawer();
  });
  // Move panel: tick or untick a block of lines, then redraw the panel's figures.
  document.addEventListener("change", (e) => {
    const ids = e.target.dataset?.mvtick;
    if (!ids) return;
    for (const id of ids.split(",")) {
      if (e.target.checked) state.mvOff.delete(id);
      else state.mvOff.add(id);
    }
    renderDrawer();
  });
  window.addEventListener("scroll", markJump, { passive: true });
  window.addEventListener("resize", markJump, { passive: true });
  window.addEventListener("afterprint", () => document.body.classList.remove("print-po"));
}

// ---------- render ----------
function render() {
  RES = compute(DATA, OVR, state.sel, state.picks);
  PLAN = buildOrderPlan(RES, OVR, (row) => ({ asks: asksFor(row) }));
  INTEG = servicesGroup(RES, (row) => ({ asks: asksFor(row) }));
  renderKpis();
  renderView();
  renderDrawer();
}

const CSV_HINT = {
  bom: "Download the BOM rows on screen",
  order: "Download the order plan (every line, with who to buy it from and the latest week to order)",
  suppliers: "Download the vendor list: share of spend, slack before go-live moves, and lines another vendor could take instead",
  quotes: "Download the sample quote comparison",
  integration: "Download the integration services, the integrators asked and the phase dates",
};
function renderView() {
  for (const b of document.querySelectorAll(".tabs [data-view]")) b.setAttribute("aria-selected", String(b.dataset.view === state.view));
  for (const v of VIEWS) $(`#v-${v}`).hidden = v !== state.view;
  $("#q").hidden = state.view !== "bom";
  $("#sort").hidden = state.view !== "bom";
  $("[data-action=csv]").title = CSV_HINT[state.view];
  if (state.view === "order") renderOrder();
  else if (state.view === "quotes") renderQuotes();
  else if (state.view === "suppliers") renderSuppliers();
  else if (state.view === "integration") renderIntegration();
  else renderTable();
}

// ---------- diagram coverage (feeds the BOM's diagram map and box filter) ----------
// Parts only: the services lines are on the Integration tab, so the off-diagram list leaves them out.
const coverage = () => buildCoverage(RES.rows.filter(isPart), COV_CFG, OVR.not_in_bom?.items ?? []);


// Left rail: parts (hardware + spares) and parts delivered, each with a band on a fixed scale so changes
// are easy to see. The plan (BASE) stays as a dashed ghost band. Integration (services, go-live) is one
// muted line underneath: it is quoted separately (Integration tab).
const RAIL_PARTS_MAX = 3e6; // $0-3M
const RAIL_WEEKS_MAX = 30; // week 0-30
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const wkRange = (w) => (w.low === w.high ? `${w.low}` : `${w.low}-${w.high}`);

/** Place a band on its track: left and width as % of the fixed scale. */
function placeBand(el, r, max) {
  const lo = Math.max(0, Math.min(r.low, max));
  const hi = Math.max(lo, Math.min(r.high, max));
  el.style.left = `${(lo / max) * 100}%`;
  el.style.width = `${((hi - lo) / max) * 100}%`;
}
/** "+2 wk vs plan", "−1 to +3 wk vs plan" or `same`. */
function weeksVsPlan(g, g0, same) {
  const dl = g.low - g0.low;
  const dh = g.high - g0.high;
  const lo = Math.min(dl, dh);
  const hi = Math.max(dl, dh);
  return !dl && !dh ? same : lo === hi ? `${signed(lo)} wk vs plan` : `${signed(lo)} to ${signed(hi)} wk vs plan`;
}

// Redraws the rail on every render(). The DOM is built once and then updated in place, so the bands
// slide (CSS transition) instead of jumping when a pick, move, choice or accepted quote changes them.
function renderKpis() {
  const rail = $("#kpis");
  if (!rail.firstChild) {
    const block = (key, label, axis) => `
      <div class="rl" id="rl-${key}">
        <small>${label}</small><b class="rl-num"></b>
        <span class="rl-track" aria-hidden="true"><i class="rl-ghost"></i><i class="rl-band"></i></span>
        <span class="rl-axis" aria-hidden="true"><span>${axis[0]}</span><span>${axis[1]}</span></span>
        <span class="rl-sub"></span>
      </div>`;
    rail.innerHTML = `${block("parts", "Parts", ["$0", "$3M"])}${block("del", "Parts delivered", ["wk 0", `wk ${RAIL_WEEKS_MAX}`])}<p class="rl-integ"></p><p class="rl-chg" hidden></p>`;
  }
  const t = RES.totals;
  const p0 = BASE.totals.parts;
  const d = RES.schedule.partsDelivered;
  const d0 = BASE.schedule.partsDelivered;
  const g = RES.schedule.goLive;
  const changed = DATA.scenarios.filter((s) => state.sel[s.id] !== s.default).length + Object.keys(state.picks).length;
  rail.classList.toggle("is-changed", changed > 0);

  const parts = $("#rl-parts");
  parts.title = `Hardware ${range(t.hardware)} and spares ${range(t.spares)}. Integration services (${range(t.services)}) are quoted separately: see the Integration tab. ${OVR.honesty_note}`;
  parts.querySelector(".rl-num").textContent = range(t.parts);
  placeBand(parts.querySelector(".rl-band"), t.parts, RAIL_PARTS_MAX);
  placeBand(parts.querySelector(".rl-ghost"), p0, RAIL_PARTS_MAX);
  const dCost = delta(sub(t.parts, p0));
  parts.querySelector(".rl-sub").textContent = !changed ? "Estimates, not quotes" : dCost === "no cost change" ? "cost same as plan" : `${dCost} vs plan`;

  const del = $("#rl-del");
  del.title = `Week the last part arrives, from go-ahead. Integration then adds assembly, FAT, shipping and install, and SAT: go-live week ${wkRange(g)}.`;
  del.querySelector(".rl-num").textContent = `Week ${wkRange(d)}`;
  placeBand(del.querySelector(".rl-band"), d, RAIL_WEEKS_MAX);
  placeBand(del.querySelector(".rl-ghost"), d0, RAIL_WEEKS_MAX);
  del.querySelector(".rl-sub").textContent = changed ? weeksVsPlan(d, d0, "delivery same") : "";

  const integ = rail.querySelector(".rl-integ");
  integ.title = `Parts plus integration services (${range(t.services)}); go-live is the end of the site acceptance test (SAT). Allow 2-8 more weeks to reach full output.`;
  integ.textContent = `With integration: ${range(t.total)} · live week ${wkRange(g)}`;

  const chg = rail.querySelector(".rl-chg");
  chg.hidden = !changed;
  chg.innerHTML = changed ? `${changed} change${changed > 1 ? "s" : ""} from plan · <button type="button" class="link" data-action="reset">Reset</button>` : "";
}

/** Line IDs the BOM is narrowed to (a diagram box, the off-diagram lines, or one line), or null for every line. */
function onlyIds() {
  if (!state.only) return null;
  if (state.only === OFF_KEY) return new Set(coverage().off.flatMap((g) => g.lines.map((l) => l.row.id)));
  return new Set(COV_CFG.boxes.some((b) => b.key === state.only) ? boxIds(coverage(), state.only) : [state.only]);
}

// ---------- diagram map (BOM tab) ----------
// The Part 1 line diagram as a filter: click a box to see the lines that build it.
const OFF_KEY = "off";
function bomMapHtml(cov) {
  if (!state.mapOpen) return `<div class="bm closed"><div class="bm-head"><b>Line diagram</b><button type="button" class="link" data-bmtoggle>Show</button></div></div>`;
  const btn = (key, label, n, cls = "", tip = "") => {
    const on = cls !== " in" && state.only === key;
    return `<button type="button" class="bm-bx${cls}${on ? " sel" : ""}" data-bmap="${esc(key)}"${cls === " in" ? "" : ` aria-pressed="${on}"`}${tip ? ` title="${esc(tip)}"` : ""}>${esc(label)}${n === null ? "" : `<b>${n}</b>`}</button>`;
  };
  const cols = cov.columns
    .map((c) => {
      const items = c.items
        .map((k) => {
          if (k.startsWith("in:")) {
            const i = cov.inputs.find((x) => `in:${x.key}` === k);
            return btn(i.opens, i.label, null, " in", `${i.note} Click to see the ${cov.boxes.find((b) => b.key === i.opens).label} lines.`);
          }
          const b = cov.boxes.find((x) => x.key === k);
          return btn(b.key, b.label, b.lines.length, "", b.note);
        })
        .join("");
      return `<div class="bm-col"><h3>${esc(c.title)}</h3><div class="bm-items">${items}</div></div>`;
    })
    .join("");
  const nOff = cov.off.reduce((n, g) => n + g.lines.length, 0);
  const off = btn(OFF_KEY, `Not on the diagram: ${cov.off.map((g) => g.title.toLowerCase()).join(", ")}`, nOff, " offd", "Lines the line can't run without that the diagram doesn't draw");
  return `<div class="bm"><div class="bm-head"><b>Line diagram</b><span class="muted">Click a box to see the lines that build it.</span><button type="button" class="link" data-bmtoggle>Hide</button></div><div class="bm-map">${cols}</div>${off}</div>`;
}

function visibleRows() {
  const only = onlyIds();
  let rows = RES.rows.filter((r) => {
    if (!isPart(r)) return false; // services: Integration tab
    if (only && !only.has(r.id)) return false;
    if (!state.q) return true;
    const hay = `${r.id} ${shortName(r, COV_CFG)} ${r.line.purpose ?? ""} ${r.line.component} ${r.line.display_label ?? ""} ${r.option.vendor} ${r.option.model} ${r.option.part_number} ${r.station}`.toLowerCase();
    return hay.includes(state.q);
  });
  if (state.sort) {
    const [k, dir] = state.sort.split("_");
    const val = k === "price" ? (r) => [r.ext.high, r.ext.low] : (r) => [r.lead.high, r.lead.low];
    const s = dir === "asc" ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      return s * (va[0] - vb[0]) || s * (va[1] - vb[1]) || a.index - b.index;
    });
  }
  // Always grouped by station, in BOM order (stable sort keeps the order within a station).
  return [...rows].sort((a, b) => RES.stations.indexOf(a.station) - RES.stations.indexOf(b.station));
}

const partName = (r) => (r.replacedBy ? `${r.replacedBy.label} (in place of the ${r.line.component.split(":")[0].toLowerCase()})` : r.line.display_label || r.line.component);

/** Stations that hold parts (the Services station is on the Integration tab). */
const stationsOf = (res) => res.stations.filter((st) => res.rows.some((r) => r.station === st && isPart(r)));

function renderTable() {
  $("#sort").value = state.sort;
  const rows = visibleRows();
  const only = onlyIds();
  const cov = coverage();
  const box = cov.boxes.find((b) => b.key === state.only);
  CUR_BOX = box ?? null;
  $("#bmap").innerHTML = bomMapHtml(cov);
  // Phones show the map as one sideways row: bring the selected box into view.
  const map = $("#bmap .bm-map");
  const sel = $("#bmap .bm-map .bm-bx.sel");
  if (map && sel && map.scrollWidth > map.clientWidth) map.scrollLeft = sel.offsetLeft - 24;
  const what = box
    ? `the ${only.size} lines that build <b>${esc(box.label)}</b>`
    : state.only === OFF_KEY
      ? `the ${only.size} lines <b>not on the diagram</b>`
      : `<b>${esc(state.only)}</b> only`;
  $("#only").hidden = !only;
  $("#only").innerHTML = only
    ? `<span>Showing ${what}.</span><button type="button" class="link" data-action="only-clear">Show all lines</button>`
    : "";
  // Station share of parts spend, at the midpoint of each range. Bars are scaled to the largest station.
  const total = mid(RES.totals.parts);
  const biggest = Math.max(...stationsOf(RES).map((st) => mid(RES.byStation.get(st))));
  const stations = [...new Set(rows.map((r) => r.station))];
  const html = stations
    .map((st) => {
      const sum = RES.byStation.get(st);
      const pct = (mid(sum) / total) * 100;
      // Lines listed in this section; "3 of 8" when a search or a diagram box narrows it.
      const shown = rows.filter((r) => r.station === st).length;
      const all = RES.rows.filter((r) => isPart(r) && r.station === st).length;
      const pr = sectionProgress(RES.rows.filter((r) => isPart(r) && r.station === st), progCtx());
      const prog = pr.started ? [pr.rfq ? `${pr.sent}/${pr.rfq} RFQs sent` : "", `${pr.ordered}/${pr.lines} ordered`].filter(Boolean).join(" · ") : "";
      return `<section class="b-card">
        <div class="b-ghead"><h2>${esc(st)} <span class="gcnt" title="Lines in this section">${shown === all ? all : `${shown} of ${all}`}${prog ? ` · ${prog}` : ""}</span></h2><span class="gbar" aria-hidden="true"><i style="width:${((mid(sum) / biggest) * 100).toFixed(1)}%"></i></span><span class="gsum">${range(sum)}</span><span class="gpct" title="Share of parts spend, at the middle of each range">${pct < 1 ? "&lt;1" : Math.round(pct)}%</span></div>
        ${rows.filter((r) => r.station === st).map(rowHtml).join("")}
      </section>`;
    })
    .join("");
  $("#body").innerHTML = rows.length ? html : `<p class="empty">No parts match "${esc(state.q)}".</p>`;
  markMore($("#body"));
}

function decisionHtml(r) {
  const d = DECISIONS.find((x) => x.anchor === r.id);
  if (!d) return "";
  const cur = state.sel[d.s.id];
  const btns = d.s.options
    .map((o) => {
      const fails = o.compliance === "fails";
      return `<button type="button" data-sc="${esc(d.s.id)}" data-opt="${esc(o.id)}" aria-pressed="${o.id === cur}" class="${fails ? "fails" : ""}" title="${esc(o.label)}">${esc(OVR.scenario_short_labels?.[o.id] ?? o.label)}${fails ? " ⚠" : ""}</button>`;
    })
    .join("");
  let eff = "";
  if (cur !== d.s.default) {
    const opt = d.s.options.find((o) => o.id === cur);
    const without = compute(DATA, OVR, { ...state.sel, [d.s.id]: d.s.default }, state.picks);
    const tp = Math.round(RES.throughput.good);
    const parts = [`${delta(sub(equipment(RES), equipment(without)))} equipment`];
    if (tp !== Math.round(without.throughput.good)) {
      const low = tp < RES.throughput.target;
      parts.push(`<span class="${low ? "bad" : ""}">${tp} plates/hr${low ? `, below the ${RES.throughput.target} target` : ""}</span>`);
    }
    if (opt.compliance === "fails") parts.push(`<span class="bad">fails food rules: ${esc(opt.compliance_note)}</span>`);
    const others = d.others.filter((id) => RES.rows.some((x) => x.id === id));
    if (others.length) parts.push(`also changes ${esc(others.join(", "))}`);
    eff = `<div class="eff">${parts.join(" · ")}</div>`;
  }
  const rec = OVR.scenario_short_labels?.[d.s.default] ?? d.s.default;
  return `<div class="dec"><span class="dl">${esc(d.label)}</span><span class="seg" role="group" aria-label="${esc(d.s.question)}">${btns}</span>${cur === d.s.default ? `<span class="rec">recommended</span>` : `<span class="rec chg">recommended: ${esc(rec)}</span>`}</div>${eff}`;
}

/** Spare weeks per scheduled line: the least of the fast and slow cases, from the live schedule. */
function spareByLine() {
  const m = new Map();
  for (const c of ["low", "high"]) for (const it of RES.schedule[c].items) m.set(it.id, Math.min(m.get(it.id) ?? Infinity, it.float));
  return m;
}
/**
 * "Sets go-live" on lines with no spare time in either schedule (computed, so it follows the lead times
 * and the reader's picks). Several lines can tie; the tooltip says how many.
 */
function firstTag(r) {
  const spare = spareByLine();
  if (spare.get(r.id) !== 0) return "";
  const tied = [...spare.values()].filter((f) => f === 0).length;
  const it = RES.schedule.high.items.find((x) => x.id === r.id) ?? RES.schedule.low.items.find((x) => x.id === r.id);
  const wait = it.waitReason === "trials" ? "after the food trials" : it.waitReason === "quote" ? "after the quote round" : "at week 0";
  const tip = `Ordered ${wait} (week ${it.order}) and arrives with the last delivery, so any delay moves go-live.${tied > 1 ? ` ${tied} lines are tied like this.` : ""} Send the RFQ at week 0.`;
  return ` <span class="tag first crit" title="${esc(tip)}">Sets go-live</span>`;
}

/** Effect of the reader's pick on this line, against the same page without it. */
function pickEffect(r) {
  if (!r.userPick) return "";
  const others = { ...state.picks };
  delete others[r.id];
  const without = compute(DATA, OVR, state.sel, others);
  const d = delta(sub(RES.totals.parts, without.totals.parts));
  const parts = [d === "no cost change" ? d : `${d} parts`];
  const g = RES.schedule.goLive;
  const w = without.schedule.goLive;
  if (g.low !== w.low || g.high !== w.high) parts.push(`<span class="bad">go-live week ${g.low}-${g.high} (was ${w.low}-${w.high})</span>`);
  const f = failing(r.option);
  if (f.length) parts.push(`<span class="bad">fails: ${esc(f.join("; "))}</span>`);
  for (const [a, b] of OVR.pick_links?.pairs ?? []) {
    if (a !== r.id) continue;
    const other = RES.rows.find((x) => x.id === b);
    if (vendorKey(other.option) === vendorKey(r.option)) parts.push(`${esc(b)} switched to match`);
    else parts.push(`<span class="bad">${esc(b)} has no ${esc(r.option.vendor.split(/[ (,]/)[0])} option: check what the robot price includes</span>`);
  }
  return `<div class="eff">Your pick: ${parts.join(" · ")} <button type="button" class="link" data-pick="${esc(r.id)}" data-idx="${r.recIndex}">Undo</button></div>`;
}

let CUR_BOX = null; // diagram box the BOM is filtered to, for the "also on other boxes" tag
/** Short tags on the collapsed row: only what needs attention. The rest is in the expanded strip. */
function rowTags(r, fails) {
  if (r.qty <= 0) return '<span class="tag">not bought</span>';
  const t = [];
  if (fails) t.push('<span class="tag bad">fails a food rule</span>');
  const d = DECISIONS.find((x) => x.anchor === r.id);
  if (d) t.push(`<span class="tag ch" title="${esc(`${d.label}: open the line to change it`)}">${state.sel[d.s.id] === d.s.default ? "design choice" : "choice changed"}</span>`);
  if (r.userPick) t.push('<span class="tag mine">your pick</span>');
  const others = CUR_BOX?.lines.find((l) => l.row.id === r.id)?.others ?? [];
  if (others.length) t.push(`<span class="tag" title="${esc(`Also on ${others.join(", ")}`)}">also on ${others.length} other box${others.length > 1 ? "es" : ""}</span>`);
  // Stage, in the same words everywhere: RFQ sent wk 0, Quotes requested from N vendors, Ordered.
  // Lines with sample quotes back show their quote tag instead.
  const stage = lineStage(r, progCtx());
  const asks = sentOptions(r.id, state.sent).length;
  const said = sampleItem(r.id) ? "" : stage === STAGES.ORDERED ? "Ordered" : asks > 1 ? `Quotes requested from ${asks} vendors` : stage === STAGES.SENT ? "RFQ sent wk 0" : "";
  const asked = said ? `<span class="b-st">${said}</span>` : "";
  return t.join("") + firstTag(r) + quoteTag(r.id) + asked;
}

/**
 * The one action for a bought line: buy it (catalog), request a quote (opens the vendor's Send RFQ
 * panel with just this line and its linked lines ticked), or open the drafted PO once a quote is accepted.
 */
function itemAction(r) {
  if (r.qty <= 0) return "";
  const id = esc(r.id);
  if (r.path !== "rfq") {
    const buy = r.option.purchase_url
      ? `<button type="button" class="btn" data-buy="${id}" title="Opens the seller's page in a new tab${r.option.part_number ? " and copies the part number" : ""}. The page can't add it to a cart for you.">Buy ↗</button>`
      : "";
    return buy + markOrdered(r.id);
  }
  if (state.acc[r.id] !== undefined) return `<button type="button" class="btn" data-po="${id}">Draft PO</button>`;
  if (sampleItem(r.id) || !rfqGroupOf(r.id)) return ""; // sample quotes are back: the strip offers Review quotes
  return `<button type="button" class="btn" data-rfqline="${id}" title="Opens the RFQ to ${esc(rfqGroupOf(r.id).name)} with just this line ticked">${state.sent[sentKey(r.id, r.optIndex)] !== undefined ? "Quote requested ✓" : "Request quote"}</button>`;
}

/** The buyer's own "this catalog line is ordered" mark; the page can't see a purchase go through. */
function markOrdered(id) {
  const on = state.ordered[id] !== undefined;
  return on
    ? `<span class="mk-on">Ordered ✓ · <button type="button" class="link" data-markord="${esc(id)}">Undo</button></span>`
    : `<button type="button" class="btn ghost mk" data-markord="${esc(id)}" title="Mark this line ordered once you've bought it">Mark ordered</button>`;
}

/** BOM row: ID, short name and purpose, as on the Coverage tab. Click to open the buying details. */
function rowHtml(r) {
  const off = r.qty <= 0;
  const open = state.expanded.has(r.id);
  const fails = foodRules(r.option, r.line.food_exposure).some((x) => x.status === "fails");
  const qty = r.qty > 1 ? ` <span class="b-qty">× ${r.qty}</span>` : "";
  const purpose = r.line.purpose ?? COV_CFG.box_fixes?.[r.id]?.purpose ?? "";
  return `<div class="brow${off ? " off" : ""}${fails ? " fails" : ""}${open ? " open" : ""}" id="row-${esc(r.id)}">
    <div class="b-head">
      <button type="button" class="b-main" data-toggle="${esc(r.id)}" aria-expanded="${open}"><span class="b-id">${esc(r.id)}</span><span class="b-part">${esc(shortName(r, COV_CFG))}${qty}<span class="b-pu">${esc(purpose)}</span></span></button>
      <span class="b-tags">${rowTags(r, fails)}<span class="chev" aria-hidden="true">${open ? "▾" : "▸"}</span></span>
    </div>
    ${open ? expandHtml(r) : ""}
  </div>`;
}

/** Expanded strip: who to buy from, quantity, price, lead time, food rules and how to buy. */
function expandHtml(r) {
  const o = r.option;
  const off = r.qty <= 0;
  const was = r.qty !== r.line.default_qty && !r.extra;
  const rules = ruleChips(foodRules(o, r.line.food_exposure), true);
  const model = [o.model, o.part_number ? `Part no. ${o.part_number}` : ""].filter(Boolean).join(" · ");
  const n = rivals(r).length;
  const notes = [
    r.line.added ? `<p class="b-note">${esc(r.line.added)}</p>` : "",
    o.corrected ? `<p class="corr">${esc(o.corrected)}</p>` : "",
    r.extra ? '<p class="b-note">Comes with the SCARA choice.</p>' : "",
  ].join("");
  return `<div class="bx">
    <div class="bx-grid">
      <div class="bx-v"><small>Vendor</small><b>${esc(o.vendor)}</b>${model ? `<span class="muted">${esc(model)}</span>` : ""}</div>
      <div><small>Qty</small><b>${r.qty}</b>${was ? `<span class="muted">was ${r.line.default_qty}</span>` : ""}</div>
      <div><small>Price</small>${off ? "–" : `<b>${range(r.ext)}</b>${r.qty > 1 ? `<span class="muted">${range(r.unit)} each</span>` : ""}${r.tooling.high ? `<span class="muted">incl. ${range(r.tooling)} tooling</span>` : ""}`}<span class="muted">${esc(tierLabel(o))}</span></div>
      <div><small>Lead time</small><b>${weeks(r.lead)}</b><span class="muted">${esc(o.lead_time_tag ?? basis(o.lead_time_basis))}</span></div>
      <div class="bx-rules"><small>Food rules</small>${rules || '<span class="muted">None apply</span>'}</div>
      <div><small>Buy</small>${buyLink(o)}${o.spec_url ? `<span class="muted">${link(o.spec_url, "spec sheet")}</span>` : ""}</div>
    </div>
    ${basisNote(`Price, ${esc(lcFirst(tierLabel(o)))}`, priceWhy(o))}
    ${basisNote(`Lead time${o.lead_time_tag ? `, ${esc(o.lead_time_tag)}` : ""}`, leadWhy(o))}
    ${notes}${decisionHtml(r)}${pickEffect(r)}
    <div class="bx-act">${itemAction(r)}${n ? `<button type="button" class="btn" data-alt="${esc(r.id)}">Compare ${n} alternative${n > 1 ? "s" : ""} →</button>` : `<button type="button" class="btn ghost" data-alt="${esc(r.id)}">Why this option →</button>`}${sampleItem(r.id) ? `<button type="button" class="btn qbtn" data-quote="${esc(r.id)}">Review quotes (sample)</button>` : ""}${r.line.purpose && partName(r) !== shortName(r, COV_CFG) ? `<span class="b-spec" title="${esc(partName(r))}">${esc(partName(r))}</span>` : ""}</div>
  </div>`;
}

// ---------- expanded row ----------
const basis = (b) => (b === "public" ? "listed" : "estimate");
/** Lead-time basis from the lead-time research: "published", "benchmark" or "judgment" (services have none). */
const LEAD_LEGEND = "Lead-time basis: published = vendor page states it · benchmark = industry figure for this kind of part · judgment = our estimate, confirm in the RFQ.";
/** How a price was built (model.js tiers): List price, Partly listed, Estimated from a source, Judgment. */
const tierLabel = (o) => TIERS.find((t) => t.key === tierOf(o))?.label ?? "";
const PRICE_LEGEND = "Price basis: list price = copied from a vendor page · partly listed = listed parts plus an estimate · estimated from a source = AI estimate from a cited guide or rate · judgment = AI estimate with no cited page.";
const priceWhy = (o) => (o.price_note ? `${esc(o.price_note)}${o.price_source_url ? ` ${link(o.price_source_url, "price source ↗")}` : ""}` : "");
/** A basis note: label, then the reason, clamped to two lines with a "more" link that opens it in place. */
const basisNote = (label, html) => (html ? `<div class="bx-n"><p class="bx-nc"><span class="bx-nl">${label}:</span> ${html}</p><button type="button" class="link bx-more" data-more hidden>more</button></div>` : "");
/** Show "more" only where a note is actually cut off (call after the notes are on the page). */
function markMore(root) {
  for (const n of root?.querySelectorAll(".bx-n:not(.full) .bx-nc") ?? []) n.nextElementSibling.hidden = n.scrollHeight <= n.clientHeight + 1;
}
/**
 * The lead-time reason as shown to the reader: internal shorthand is taken out (the 10-week cap we set
 * for custom machines, and our line IDs); the rest of the explanation is kept as written.
 */
function leadReason(t) {
  return (t ?? "")
    .replace(/,?\s*(?:so\s+)?held (?:to the 10-week cap|at or under 10 weeks)(?: until (?:a quote says otherwise|quoted))?/g, "")
    .replace(/\s+under the cap/g, "")
    .replace(/\s+across [A-Z]{2}-\d{2}(?:\/\d{2})*/g, "")
    .replace(/\s*\([A-Z]{2}-\d{2}\)/g, "")
    .replace(/\s*;\s*\./g, ".")
    .trim();
}
const leadWhy = (o) => (o.lead_time_rationale ? `${esc(leadReason(o.lead_time_rationale))}${o.lead_time_source_url ? ` ${link(o.lead_time_source_url, "source ↗")}` : ""}` : "");
const buyLink = (o) => link(o.purchase_url, `${PATH_LABEL[o.purchase_path]} ↗`, PATH_HINT[o.purchase_path]) || esc(PATH_LABEL[o.purchase_path]);

// ---------- helpers for the alternatives panel ----------
const mid = (p) => (p.low + p.high) / 2;
const failing = (o) => (o.compliance ?? []).filter((c) => c.status === "fails").map((c) => c.requirement);
const rivals = (r) => r.alternatives.filter((a) => !a.scenario_option); // scenario-only options are not rivals

const askLine = (r) => (r.repick?.rfq_questions?.length && !r.repick.reason_by_id?.[r.id] ? `<p class="ask"><b>Ask ${esc(r.option.vendor.split(" ")[0])} in the RFQ:</b> ${r.repick.rfq_questions.map(esc).join(" · ")}</p>` : "");

/**
 * Alternatives panel: one comparison table, options as columns (the plan's pick first), rows grouped
 * by cost, time, food rules, buying and why. Go-live and cost come from rerunning compute() with each
 * option picked, the same way the quote comparison scores quotes.
 */
const ICON = { confirmed: "✓", vendor_must_confirm: "○", fails: "✕", not_checked: "–" };
/** Short reason for a failed food rule, from the vendor's evidence: "IP65 only", "rated from 5 °C". */
function failReason(rule, reqs) {
  const bad = reqs.filter((c) => c.status === "fails");
  const ev = bad.map((c) => c.evidence).join(" ");
  const ip = ev.match(/IP\s?(\d\d)\b/);
  if (rule.key === "ip67" && ip) return `IP${ip[1]} only`;
  const t = ev.match(/(-?\d+)\s*°\s*C\s*[-–]/);
  if (rule.key === "cold" && t) return `rated from ${t[1]} °C`;
  const r0 = bad[0]?.requirement ?? "";
  return r0.length > 28 ? `${r0.slice(0, 27)}…` : r0;
}
function statusCell(status, title, reason = "") {
  if (!status) return { html: "", key: "" };
  const word = { confirmed: "in writing", vendor_must_confirm: "confirm", fails: reason || "fails", not_checked: "not checked" }[status];
  return { html: `<span class="${status === "fails" ? "x" : ""}" title="${esc(title)}">${ICON[status]} ${esc(word)}</span>`, key: status };
}
function weeksDelta(a, b) {
  const lo = a.low - b.low;
  const hi = a.high - b.high;
  if (!lo && !hi) return "";
  const f = (v) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : "0");
  if (lo === hi) return `${f(lo)} wk`;
  if (lo >= 0 && hi >= 0) return `+${Math.min(lo, hi)}-${Math.max(lo, hi)} wk`;
  if (lo <= 0 && hi <= 0) return `−${Math.min(-lo, -hi)}-${Math.max(-lo, -hi)} wk`;
  return `${f(lo)} to ${f(hi)} wk`;
}
/** Where the vendor is, from the bracket in its name ("MGS Machine Corp. (US, Minnesota)"); "" when the bracket isn't a place. */
const COUNTRY = /^(US|UK|Denmark|Italy|Germany|Japan|Canada|Switzerland|Sweden|France|Netherlands)$/;
function place(vendor) {
  const segs = (vendor.match(/\(([^)]*)\)/)?.[1] ?? "").split(";")[0].split(",").map((x) => x.trim());
  const isPlace = (x) => COUNTRY.test(x) || /^[A-Z]{2}$/.test(x) || /^[A-Z][a-z]+( [A-Z][a-z]+)* [A-Z]{2}$/.test(x);
  if (!segs.some(isPlace)) return "";
  // "Motoman, US" -> "US": drop a brand name in front of the country.
  const out = COUNTRY.test(segs.at(-1)) && !COUNTRY.test(segs[0]) ? segs.at(-1) : segs.join(", ");
  return out.length <= 24 ? out : "";
}
const scenarioLabel = (id) => {
  const sc = DATA.scenarios.find((s) => s.options.some((o) => o.id === id));
  return sc ? (OVR.decision_labels?.[sc.id] ?? sc.question) : "a design choice";
};

function altHtml(r) {
  const opts = [r.option, ...r.alternatives];
  const exp = r.line.food_exposure;
  const rules = OVR.order_vendors?.rules;
  const canPick = !r.replacedBy && !r.extra;
  const single = opts.length === 1;
  const onOrder = new Map(suppliers(RES, OVR).map((v) => [v.name, v.rows.length]));
  const g0 = RES.schedule.goLive;
  const cols = opts.map((o, i) => {
    const idx = r.line.options.indexOf(o);
    const plan = i === 0;
    // The BOM's own first option is priced as the BOM prices it (with any material premium).
    const price = plan ? r.unit : idx === 0 && !o.qty_price_breaks ? r.line.price_used_usd : o.unit_price_usd;
    const lead = plan ? r.lead : idx === 0 && !o.qty_price_breaks ? r.line.lead_used_weeks : o.lead_time_weeks;
    const pickOk = !plan && canPick && idx >= 0 && pickable(r.line, idx) && !o.scenario_option;
    let after = null;
    if (pickOk) after = compute(DATA, OVR, state.sel, applyPick({ ...state.picks }, r.id, idx));
    const cost = plan ? null : after ? sub(after.totals.parts, RES.totals.parts) : { low: (price.low - r.unit.low) * r.qty, high: (price.high - r.unit.high) * r.qty };
    return { o, i, idx, plan, price, lead, pickOk, after, cost, name: vendorName(o.vendor, rules) };
  });
  const sched = RES.schedule.high.items.some((x) => x.id === r.id) || RES.schedule.low.items.some((x) => x.id === r.id);
  const goCell = (c) => {
    if (c.plan) return { html: `Week ${g0.low}-${g0.high}`, key: "same" };
    if (!c.after) return { html: '<span class="muted">–</span>', key: "?" };
    const g = c.after.schedule.goLive;
    if (g.low === g0.low && g.high === g0.high) {
      const slower = c.lead.high > r.lead.high || c.lead.low > r.lead.low;
      const why = !sched ? "not on the schedule" : slower ? "slack absorbs it" : "";
      return { html: `Same${why ? `<small>${why}</small>` : ""}`, key: "same" };
    }
    return { html: `Week ${g.low}-${g.high}<small>${g.high > g0.high || g.low > g0.low ? "later" : "earlier"} than the plan</small>`, key: `${g.low}-${g.high}` };
  };
  const ruleCell = (c, rule) => {
    const fr = foodRules(c.o, exp).find((x) => x.rule.key === rule.key);
    if (!fr) return { html: '<span class="muted">–</span>', key: "-" };
    const tip = fr.reqs.length ? fr.reqs.map((q) => `${STATUS[q.status].text}: ${q.requirement}. ${q.evidence}`).join("\n\n") : `${rule.hint}: not stated by the vendor yet`;
    return statusCell(fr.status, tip, fr.status === "fails" ? failReason(rule, fr.reqs) : "");
  };
  const isRuleReq = (q) => RULES.some((x) => x.re.test(q));
  const more = [...new Set(cols.flatMap((c) => (c.o.compliance ?? []).map((q) => q.requirement)).filter((q) => !isRuleReq(q)))];
  const reqCell = (c, q) => {
    const x = (c.o.compliance ?? []).find((y) => y.requirement === q);
    return x ? statusCell(x.status, x.evidence, x.status === "fails" ? "fails" : "") : { html: "", key: "" };
  };
  const vendorCell = (c) => {
    const n = onOrder.get(c.name) ?? 0;
    const where = place(c.o.vendor);
    const status = n ? `on order<small>${n} line${n > 1 ? "s" : ""} with ${esc(c.name)}</small>` : "new vendor";
    return { html: `${where ? `${esc(where)} · ` : ""}${status}`, key: n ? "on" : "new" };
  };
  const actCell = (c) => {
    if (c.plan) return { html: `<span class="inplan2">✓ In the plan</span>${itemAction(r) ? `<span class="act-item">${itemAction(r)}</span>` : ""}`, key: "a" };
    if (c.pickOk) return { html: `<button type="button" class="btn" data-pick="${esc(r.id)}" data-idx="${c.idx}">${c.idx === r.recIndex ? "Back to recommended" : "Use this"}</button>`, key: "b" };
    return { html: `<span class="muted">Comes with ${esc(c.o.scenario_option ? scenarioLabel(c.o.scenario_option) : "a design choice")}</span>`, key: "c" };
  };

  // Each row: label and one cell per column; `key` decides whether every option matches.
  const sections = [
    ["Cost", [
      ["Price each", (c) => ({ html: `${range(c.price)}<small>${esc(tierLabel(c.o))}${r.qty > 1 ? ` · ×${r.qty}` : ""}</small>`, key: `${c.price.low}-${c.price.high}` })],
      single ? null : ["vs plan", (c) => (c.plan ? { html: '<span class="muted">–</span>', key: "0" } : { html: delta(c.cost) === "no cost change" ? "Same" : delta(c.cost), key: delta(c.cost) === "no cost change" ? "0" : delta(c.cost) })],
      cols.some((c) => c.o.price_note) ? ["Price basis", (c) => ({ html: `<span class="lt-why">${priceWhy(c.o) || '<span class="muted">–</span>'}</span>`, key: c.o.price_note ?? "" })] : null,
    ]],
    ["Time", [
      ["Lead time", (c) => {
        const sub = [c.o.lead_time_tag, !c.plan ? weeksDelta(c.lead, r.lead) : ""].filter(Boolean).join(" · ");
        return { html: `${weeks(c.lead)}${sub ? `<small>${esc(sub)}</small>` : ""}`, key: `${c.lead.low}-${c.lead.high}` };
      }],
      ["Go-live", goCell],
      cols.some((c) => c.o.lead_time_rationale) ? ["Lead-time basis", (c) => ({ html: `<span class="lt-why">${leadWhy(c.o) || '<span class="muted">–</span>'}</span>`, key: leadReason(c.o.lead_time_rationale) })] : null,
    ]],
    ["Food rules", cols.some((c) => foodRules(c.o, exp).length) ? RULES.map((rule) => [rule.label, (c) => ruleCell(c, rule)]) : []],
    ["Buying", [
      ["How", (c) => ({ html: buyLink(c.o), key: c.o.purchase_path })],
      ["Vendor", vendorCell],
    ]],
    ["Why", [["Why", (c) => ({ html: `<span class="why" title="${esc(c.o.why ?? "")}">${esc(c.o.why ?? "")}</span>`, key: c.i })]]],
  ];
  const hide = state.altHide && !single;
  const rowHtml = (label, fn, cls = "") => {
    const cells = cols.map((c) => ({ c, ...fn(c) }));
    const same = !single && cells.every((x) => x.key === cells[0].key);
    if (same && hide) return "";
    return `<tr class="${cls}${same ? " same" : ""}"><th>${esc(label)}</th>${cells.map((x) => `<td class="${x.c.plan ? "pl" : ""}">${x.html}</td>`).join("")}</tr>`;
  };
  // No section labels: groups are separated by a slightly darker rule on their first row.
  let body = "";
  for (const [title, rows] of sections) {
    const list = rows.filter(Boolean);
    if (!list.length) continue;
    const inner = list.map(([l, fn]) => rowHtml(l, fn)).join("");
    if (!inner) continue;
    body += inner.replace('<tr class="', '<tr class="g1 ');
    if (title === "Food rules" && more.length) {
      body += `<tr class="morebtn"><th colspan="${cols.length + 1}"><button type="button" class="link" data-altmore aria-expanded="${state.altMore}">${state.altMore ? "Hide" : "More"} requirements (${more.length})</button></th></tr>`;
      if (state.altMore) body += more.map((q) => rowHtml(q, (c) => reqCell(c, q), "req")).join("");
    }
  }
  body += `<tr class="act"><th></th>${cols.map((c) => { const a = actCell(c); return `<td class="${c.plan ? "pl" : ""}">${a.html}</td>`; }).join("")}</tr>`;
  // Request quote: a checkbox at the top of each RFQ option's column (the plan's ticked, alternatives
  // not), so several vendors can quote the same item. Catalog options have a list price.
  if (state.altReqFor !== r.id) {
    state.altReqFor = r.id;
    state.altReq = new Set(r.path === "rfq" && rfqGroupOf(r.id) ? [r.optIndex] : []);
  }
  const alts = new Map(altOptions(r, OVR, RULES).map((a) => [a.idx, a]));
  const asked = new Set(sentOptions(r.id, state.sent));
  const canAsk = (c) => (c.plan ? r.path === "rfq" && !!rfqGroupOf(r.id) : alts.has(c.idx));
  const reqHead = (c) => {
    if (single) return "";
    if (c.o.purchase_path !== "rfq") return '<span class="rq muted">List price, no quote needed</span>';
    if (!canAsk(c)) return !c.plan && !c.o.scenario_option && c.name === cols[0].name ? '<span class="rq muted">Same vendor as the plan</span>' : "";
    const why = [asked.has(c.idx) ? "Requested wk 0" : "", alts.get(c.idx)?.fails.length ? failText(alts.get(c.idx).fails) : ""].filter(Boolean).join(" · ");
    return `<label class="rq"><input type="checkbox" data-altreq="${c.idx}"${state.altReq.has(c.idx) ? " checked" : ""}> Request quote</label>${why ? `<span class="rq-why">${esc(why)}</span>` : ""}`;
  };
  const ticked = cols.filter((c) => canAsk(c) && state.altReq.has(c.idx));
  const nv = new Set(ticked.map((c) => c.name)).size;
  const reqGo = cols.some(canAsk) && !single
    ? `<div class="rq-go"><button type="button" class="btn${nv ? " primary" : ""}" data-altreqgo${nv ? "" : " disabled"}>${nv > 1 ? `Request quotes from ${nv} vendors` : nv ? "Request a quote from 1 vendor" : "Request quotes"}</button><span class="muted">${nv ? "One email per vendor, each for its own model" : "Tick the vendors to ask"}</span></div>`
    : "";
  const head = cols
    .map((c) => `<th class="${c.plan ? "pl" : ""}">${reqHead(c)}<b>${esc(single ? "Only option found" : c.name)}</b><small>${esc(single ? `${c.name} · ${c.o.model}` : c.o.model)}</small>${c.plan ? '<span class="inplan2">In the plan</span>' : c.idx === r.recIndex ? '<span class="muted rec2">Recommended</span>' : ""}</th>`)
    .join("");
  const corr = `${r.line.added ? `<p class="b-note">${esc(r.line.added)}</p>` : ""}${r.option.corrected ? `<p class="corr">${esc(r.option.corrected)}</p>` : ""}`;
  return `<div class="dr-head"><div><h2 id="dr-title">${esc(r.id)} ${esc(shortName(r, COV_CFG))}: ${single ? "the only option found" : `${opts.length} options`}</h2><small>${esc(r.line.purpose ?? "")} · ${esc(r.station)}</small></div><div class="dr-tools">${single ? "" : `<label class="althide"><input type="checkbox" data-althide${state.altHide ? " checked" : ""}> Hide rows that match</label>`}<button type="button" class="btn" data-qclose>Close</button></div></div>
    <div class="alt">${corr}<div class="act-wrap"><table class="actb${single ? " single" : ""}"><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div>${reqGo}
    <p class="legend">✓ confirmed in writing · ○ vendor must confirm · ✕ fails · hover a cell for the vendor's evidence</p><p class="legend">${PRICE_LEGEND}</p>${cols.some((c) => c.o.lead_time_tag) ? `<p class="legend">${LEAD_LEGEND}</p>` : ""}${askLine(r)}</div>`;
}

// ---------- order plan ----------
/** What to ask the vendor to confirm in writing: open requirements, plus food rules nobody has checked. */
function asksFor(row) {
  const o = row.option;
  const out = (o.compliance ?? []).filter((c) => c.status === "vendor_must_confirm").map((c) => c.requirement);
  for (const x of foodRules(o, row.line.food_exposure)) if (x.status === "not_checked") out.push(`${x.rule.label} (not stated yet)`);
  return out;
}
// One row per vendor (RFQ) or seller (catalog), in the BOM row style. Click to open its lines.
const ORDER_BY_HINT = "Latest week to place the order without moving go-live (the earlier of the fast and slow schedules). Week 0 is the project go-ahead.";
const span = (x) => `${x[0]}-${x[1]}`;
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** A line in the BOM row style: mono ID (opens it in the BOM), name ×qty, grey purpose, price. */
function lineRowHtml(row) {
  const purpose = row.line.purpose ?? COV_CFG.box_fixes?.[row.id]?.purpose ?? "";
  const mine = row.userPick ? ` <span class="otag">your pick</span> <button type="button" class="link" data-pick="${esc(row.id)}" data-idx="${row.recIndex}">Undo</button>` : "";
  return `<div class="vl"><button type="button" class="b-id" data-only="${esc(row.id)}" title="Open ${esc(row.id)} in the bill of materials">${esc(row.id)}</button><span class="b-part">${esc(qtyName(row))}${mine}<span class="b-pu">${esc(purpose)}</span></span><span class="sr-num">${range(row.ext)}</span></div>`;
}

/** An open vendor row: advice for big or shared vendors, its lines, and the send / buy actions. */
function ordDetail(g, kind, v) {
  const key = `${kind}:${g.key}`;
  const how = kind === "rfq" ? "RFQ" : [...new Set(g.lines.map((l) => PATH_LABEL[l.row.path]))].join(", ");
  const advice = MIXED.has(g.name)
    ? '<p class="vd2-facts">Lines shared by the two robot vendors: send this to both KUKA and Yaskawa, and each quotes the share for its own robots.</p>'
    : v?.flag
    ? '<p class="vd2-facts">Over 40% of parts spend: tie payments to delivery and acceptance, and get a second quote.</p>'
    : "";
  const act =
    kind === "rfq"
      ? `${g.lines.filter((l) => sampleItem(l.row.id)).map((l) => `<button type="button" class="btn" data-quote="${esc(l.row.id)}">Review ${esc(l.row.id)} quotes (sample)</button>`).join("")}`
      : g.url ? link(g.url, `${how} ↗`) : "";
  return `<div class="vd2">${advice}${g.lines.map((l) => lineRowHtml(l.row)).join("")}<div class="ord-act">${act}<button type="button" class="btn ghost" data-pcsv="${esc(key)}">Packet CSV</button>${kind === "rfq" ? link(g.url, "Vendor page ↗") : ""}</div></div>`;
}

function ordRow(g, kind, vendors) {
  const key = `${kind}:${g.key}`;
  const open = state.ordOpen.has(key);
  const v = vendors.get(g.name);
  const share = mid(g.total) / mid(RES.totals.parts);
  const sets = !!v?.slack && Math.min(v.slack.low, v.slack.high) === 0;
  const tags = `${sets ? '<span class="otag">Sets go-live</span>' : ""}${v?.flag ? `<span class="otag">${Math.round(v.share * 100)}% of parts</span>` : ""}`;
  const a = DATA.critical_path.assumptions;
  const quotesBack = g.lines.filter((l) => sampleItem(l.row.id)).map((l) => `${sampleItem(l.row.id).quotes.length} quotes back (sample)`);
  const when =
    kind === "rfq"
      ? vendorSent(g) || whenText(g.orderBy)
      : `order by week ${g.orderBy}`;
  const how = kind === "rfq" ? "RFQ" : [...new Set(g.lines.map((l) => PATH_LABEL[l.row.path]))].join(", ");
  const competing = kind === "rfq" ? sentStatus(g, state.sent).competing : 0;
  const sub = [plural(g.lines.length, "line"), how, when, ...quotesBack, competing ? `+${competing} competing quote${competing > 1 ? "s" : ""} requested` : ""].filter(Boolean).join(" · ");
  const detail = open ? ordDetail(g, kind, v) : "";
  // The send button sits beside the row's toggle (a button can't hold another button).
  const sent = kind === "rfq" && sentStatus(g, state.sent).all;
  const send = kind === "rfq" ? `<button type="button" class="btn vr-send${sent ? " ghost" : ""}" data-rfqopen="${esc(g.key)}" title="${sent ? "Sent at week 0: open to send again" : `Write and send the RFQ to ${esc(g.name)}`}">${sent ? "Sent ✓" : "Send RFQ"}</button>` : "";
  return `<div class="vr${open ? " open" : ""}">
    <div class="vr-h"><button type="button" class="sr" data-ordopen="${esc(key)}" aria-expanded="${open}">
      <span class="sr-l1"><span class="sr-name">${esc(g.name)}</span>${tags}<span class="sr-num">${range(g.total)}</span></span>
      <span class="sr-l2"><span title="${esc(ORDER_BY_HINT)}">${esc(sub)}</span><span class="sr-share">${pctText(share)}</span></span>
    </button>${send}</div>
    ${detail}
  </div>`;
}

function renderOrder() {
  const a = DATA.critical_path.assumptions;
  const { rfq, buy } = PLAN;
  const vendors = new Map(suppliers(RES, OVR).map((v) => [v.name, v]));
  const sp = stepProgress(PLAN, progCtx());
  const step = (x, what) => (x.started ? `<small class="prog">${x.done} of ${x.total} ${what}</small>` : "");
  $("#v-order").innerHTML = `
    <ol class="steps">
      <li><span class="n">1</span><div><b>Send RFQs now</b><span>${rfq.groups.length} vendors · ${rfq.lines} lines · ${range(rfq.total)}</span><small>Quotes take about ${span(a.rfq_weeks)} weeks</small>${step(sp.send, "vendors sent")}</div></li>
      <li><span class="n">2</span><div><b>Buy from catalog</b><span>${buy.groups.length} sellers · ${buy.lines} lines · ${range(buy.total)}</span><small>Listed prices, no quote needed</small>${step(sp.catalog, "lines ordered")}</div></li>
      <li><span class="n">3</span><div><b>Place the quoted orders</b><span>As quotes arrive, by the week shown</span><small>${a.trials_gate_orders === false ? `Food trials (weeks ${span(a.food_trials_weeks)}) run alongside, so nothing waits on them` : `Robots, grippers and robot cables after the food trials (weeks ${span(a.food_trials_weeks)})`}</small>${step(sp.quoted, "lines ordered")}</div></li>
    </ol>
    <nav class="ojump" aria-label="Jump to a list"><button type="button" data-jump="ord-rfq">RFQs to send now <span>${rfq.groups.length}</span></button><button type="button" data-jump="ord-buy">Buy from catalog <span>${buy.groups.length}</span></button></nav>
    <section class="b-card ord" id="ord-rfq"><div class="b-ghead"><h2>RFQs to send now</h2><span class="sr-num">${rfq.groups.length} vendors · most urgent first</span></div>${rfq.groups.map((g) => ordRow(g, "rfq", vendors)).join("")}</section>
    <section class="b-card ord" id="ord-buy"><div class="b-ghead"><h2>Buy from catalog</h2><span class="sr-num">${buy.groups.length} sellers</span></div>${catalogList()}</section>
    <p class="foot">Parts only: integration services go in one integrator RFQ on the <button type="button" class="link" data-view="integration">Integration</button> tab. Prices are budget ranges in USD, not quotes; the share is of parts spend, at the middle of each range. "Order by" is the latest week to place the order without moving go-live; the RFQ goes out at week 0 so quotes are back in time. Export CSV (top right) saves this whole plan.</p>`;
  markJump();
}

/** Jump bar: highlight the list in view. It sits under the sticky top bar, so sections scroll to below both. */
function markJump() {
  const nav = $("#v-order .ojump");
  const buy = $("#ord-buy");
  if (!nav || !buy || state.view !== "order") return;
  document.documentElement.style.setProperty("--bar-h", `${$("#bar").offsetHeight}px`);
  const atBuy = buy.getBoundingClientRect().top < window.innerHeight * 0.45;
  for (const b of nav.querySelectorAll("button")) b.setAttribute("aria-current", String((b.dataset.jump === "ord-buy") === atBuy));
}

// ---------- order plan: catalog list ----------
const whenText = (w) => (w === 0 ? "needed at week 0" : `order by week ${w}`);

/** Catalog sellers with their lines shown directly: ID, name ×qty, price, buy link. */
function catalogList() {
  return PLAN.buy.groups
    .map(
      (g) => `<div class="cl-g"><div class="cl-h"><span class="sr-name">${esc(g.name)}</span><span class="muted">${whenText(g.orderBy)}${(() => {
        const n = g.lines.filter((l) => state.ordered[l.row.id] !== undefined).length;
        return n ? ` · ${n} of ${g.lines.length} ordered` : "";
      })()}</span><span class="sr-num">${range(g.total)}</span></div>${g.lines
        .map(
          ({ row }) =>
            `<div class="cl-r"><button type="button" class="b-id" data-only="${esc(row.id)}" title="Open ${esc(row.id)} in the bill of materials">${esc(row.id)}</button><span class="cl-n">${esc(qtyName(row))}</span><span class="sr-num">${range(row.ext)}</span><span class="cl-buy">${link(row.option.purchase_url, `${PATH_LABEL[row.path]} ↗`, PATH_HINT[row.path]) || esc(PATH_LABEL[row.path])}${markOrdered(row.id)}</span></div>`,
        )
        .join("")}</div>`,
    )
    .join("");
}

/**
 * RFQ email for the ticked lines of one vendor (state.rfqLines), from order.js rfqDraft. `off` holds the
 * asks ("<line>#<n>") the buyer unticked. The research's open questions are not included.
 */
const rfqDraftFor = (g) => rfqDraft(g, [...state.rfqLines], { off: state.rfqOff, name: partName, quoteWeeks: DATA.critical_path.assumptions.rfq_weeks[0] });
/** The body as it stands: generated, or the buyer's edit with only the per-item "please confirm" lines swapped. */
function rfqBody(g) {
  const d = rfqDraftFor(g);
  return state.rfqBody === null ? d.body : swapConfirm(state.rfqBody, d.confirm);
}
const rfqGroup = () => PLAN.rfq.groups.find((x) => x.key === state.rfq);
/** Plan group (RFQ vendor) that supplies a line, if it is bought by RFQ. */
const rfqGroupOf = (id) => PLAN.rfq.groups.find((g) => g.lines.some((l) => l.row.id === id));

function rfqPanelHtml(g, stepper = "") {
  const a = DATA.critical_path.assumptions;
  const d = rfqDraftFor(g);
  const on = d.asks.filter((x) => !state.rfqOff.has(x.key)).length;
  const subject = state.rfqSubject ?? d.subject;
  const ticked = g.lines.filter((l) => state.rfqLines.has(l.row.id));
  const others = g.lines.filter((l) => !state.rfqLines.has(l.row.id));
  const byLine = ticked
    .filter((l) => l.asks.length)
    .map(
      (l) => `<div class="rf-line"><div class="rf-lh"><span class="b-id">${esc(l.row.id)}</span>${esc(qtyName(l.row))}</div>${l.asks
        .map((x, n) => {
          const k = `${l.row.id}#${n}`;
          return `<label class="rf-ask"><input type="checkbox" data-rfqask="${esc(k)}"${state.rfqOff.has(k) ? "" : " checked"}> ${esc(x)}</label>`;
        })
        .join("")}</div>`,
    )
    .join("");
  const st = sentStatus(g, state.sent);
  const status = st.all ? ` · sent, reply due week ${span(a.rfq_weeks)}` : st.sent ? ` · ${st.sent} of ${st.total} lines sent` : "";
  const items = ticked.map((l) => `${l.row.id} ${qtyName(l.row)}`).join(", ");
  // Items to quote: every line of this vendor, ticked or not. Open when some are left out.
  const itemsOpen = state.rfqItemsOpen || others.length > 0;
  const itemList = g.lines
    .map((l) => `<label class="rf-ask rf-item"><input type="checkbox" data-rfqitem="${esc(l.row.id)}"${state.rfqLines.has(l.row.id) ? " checked" : ""}> <span>${esc(qtyName(l.row))}</span><span class="b-id">${esc(l.row.id)}</span></label>${state.rfqLines.has(l.row.id) ? alsoAskHtml(l.row) : ""}`)
    .join("");
  const also = new Set(altGroups(alsoKeys(), RES.rows, OVR).map((x) => x.name)).size;
  const more = `<details class="rf-asks rf-items"${itemsOpen ? " open" : ""}><summary>Items (${ticked.length} of ${g.lines.length})${also ? `<span class="muted"> · also asking ${plural(also, "other vendor")}</span>` : ""}</summary>${others.length ? `<p class="muted">${esc(g.name)} also supplies ${plural(others.length, "other line")} in your plan. <button type="button" class="link" data-rfqaddall>Tick ${others.length > 1 ? "them all" : "it"}</button></p>` : ""}${itemList}</details>`;
  return `<div class="dr-head"><div><h2 id="dr-title">Send RFQ: ${esc(g.name)}</h2><small>${esc(items || "No items ticked")}${status}</small></div><button type="button" class="btn" data-qclose>Close</button></div>
    <div class="rf">
      ${stepper}${more}
      <label class="rf-f"><span>To</span><span class="rf-to"><input type="email" name="rfqto" value="${esc(state.rfqTo)}" placeholder="Vendor's sales email (not in the BOM)">${link(g.url, "Vendor page ↗")}</span></label>
      <label class="rf-f"><span>Subject</span><input type="text" name="rfqsubj" value="${esc(subject)}"></label>
      <label class="rf-f"><span>Body</span><textarea name="rfqbody" rows="18">${esc(rfqBody(g))}</textarea></label>
      <div class="rf-f"><span>Attach</span><span><button type="button" class="link" data-pcsv="rfqsel:${esc(g.key)}">${esc(slug(g.name))}-rfq.csv</button> <span class="muted">· the ticked items with quantities and models, plus our reference for matching replies (no budget figures)</span></span></div>
      ${d.asks.length ? `<details class="rf-asks"${state.rfqAskOpen ? " open" : ""}><summary>Ask the vendor (${on} of ${d.asks.length})</summary><p class="muted">Unticked items come out of the body's "Please confirm in writing" list.</p>${byLine}</details>` : ""}
      <div class="rf-foot"><span class="muted">${esc(state.rfqNote)}</span><span class="mv-btns"><button type="button" class="btn" data-rfqcopy>Copy</button><button type="button" class="btn primary" data-rfqsend>${ticked.length && ticked.every((l) => state.sent[sentKey(l.row.id, l.row.optIndex)] !== undefined) ? "Send again" : "Send RFQ"}</button></span></div>
    </div>`;
}

/**
 * Open the Send RFQ panel for one vendor; `ids` are the lines to tick (default: all of them). With
 * `also`, competing vendors that pass the food rules are ticked under each item (the Order plan's default).
 */
function openRfq(key, btn, ids = null, also = false) {
  const g = PLAN.rfq.groups.find((x) => x.key === key);
  state.rfqMode = "plan";
  // An alternative already asked stays unticked, so it is not sent twice.
  state.rfqAlso = new Set(also ? g.lines.flatMap((l) => altOptions(l.row, OVR, RULES).filter((a) => a.on && state.sent[sentKey(l.row.id, a.idx)] === undefined).map((a) => sentKey(l.row.id, a.idx))) : []);
  state.rfqStep = 0;
  state.rfqEdits = {};
  state.rfqDone = new Set();
  state.quote = null;
  state.alt = null;
  state.move = null;
  state.rfq = key;
  state.rfqLines = new Set(ids ?? g.lines.map((l) => l.row.id));
  state.rfqOff = new Set();
  state.rfqTo = "";
  state.rfqSubject = null;
  state.rfqBody = null;
  state.rfqNote = "";
  state.rfqItemsOpen = false;
  opener = btn;
  writeHash();
  renderDrawer();
  $("#drawer [name=rfqto]")?.focus();
}

async function sendRfq(btn) {
  const g = rfqGroup();
  if (!state.rfqLines.size) {
    state.rfqNote = "Tick at least one item.";
    state.rfqItemsOpen = true;
    renderDrawer();
    return;
  }
  const subject = state.rfqSubject ?? rfqDraftFor(g).subject;
  const body = rfqBody(g);
  const url = `mailto:${encodeURIComponent(state.rfqTo.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  window.__lastMailto = url; // read by automated checks
  const a = document.createElement("a");
  a.href = url;
  a.click();
  // Mail apps can cut long mailto links short, so also put the body on the clipboard.
  const long = url.length > 1800;
  const copied = long && (await copyText(btn, body));
  for (const l of g.lines) if (state.rfqLines.has(l.row.id)) state.sent[sentKey(l.row.id, l.row.optIndex)] = 0;
  const n = state.rfqLines.size;
  state.rfqNote = `Marked ${n === g.lines.length ? "as sent" : `${plural(n, "line")} as sent`} at week 0.${long ? (copied ? " Body copied: paste it if your mail app cut it short." : " The body is long: if your mail app cut it short, use Copy and paste it.") : ""}`;
  nextStep(g.name);
  writeHash();
  render();
}

// ---------- competing quotes: one email per vendor, reviewed one at a time ----------
/** Ticked "<line>:<option>" alternatives that go out: under a ticked item (Order plan), or all (alternatives table). */
const alsoKeys = () => [...state.rfqAlso].filter((k) => state.rfqMode === "item" || state.rfqLines.has(k.slice(0, k.lastIndexOf(":"))));
/** The emails in this panel: the plan vendor's (when it is asked), then one per competing vendor. */
function rfqSteps() {
  if (state.rfqMode === "integ") return integGroups().map((x) => ({ plan: false, g: x }));
  const g = state.rfq && rfqGroup();
  const alts = altGroups(alsoKeys(), RES.rows, OVR, (row) => ({ asks: asksFor(row) }));
  return [...(g ? [{ plan: true, g }] : []), ...alts.map((x) => ({ plan: false, g: x }))];
}
function curStep() {
  const steps = rfqSteps();
  state.rfqStep = Math.max(0, Math.min(state.rfqStep, steps.length - 1));
  return steps[state.rfqStep];
}
/** After an email is sent, move to the next one not sent yet from this panel. */
function nextStep(name) {
  state.rfqDone.add(name);
  const steps = rfqSteps();
  const k = steps.findIndex((s, i) => i > state.rfqStep && !state.rfqDone.has(s.g.name));
  if (k >= 0) {
    state.rfqStep = k;
    state.rfqNote = `${state.rfqNote} Next: ${steps[k].g.name}.`.trim();
  } else if (steps.length > 1) {
    state.rfqNote = steps.length === 2 ? "Both emails sent." : `All ${steps.length} emails sent.`;
  }
}
/** "Email 1 of 3: MGS · Raque · QUPAQ"; sent ones carry a tick. */
function stepperHtml(steps) {
  if (steps.length < 2) return "";
  return `<nav class="rf-steps" aria-label="Emails to send"><span class="muted">Email ${state.rfqStep + 1} of ${steps.length}:</span> ${steps
    .map((s, i) => `<button type="button" class="link${i === state.rfqStep ? " on" : ""}" data-rfqstep="${i}"${i === state.rfqStep ? ' aria-current="step"' : ""}>${esc(s.g.name)}${state.rfqDone.has(s.g.name) ? " ✓" : ""}</button>`)
    .join('<span class="muted"> · </span>')}</nav>`;
}
function rfqHtml() {
  const steps = rfqSteps();
  const s = curStep();
  return s.plan ? rfqPanelHtml(s.g, stepperHtml(steps)) : altPanelHtml(s.g, stepperHtml(steps));
}
/** Order plan's Send RFQ panel: "Also ask: Raque · QUPAQ" under an item, a checkbox per competing vendor. */
function alsoAskHtml(row) {
  if (state.rfqMode !== "plan") return "";
  const alts = altOptions(row, OVR, RULES);
  if (!alts.length) return "";
  return `<div class="rf-also"><span class="muted">Also ask:</span> ${alts
    .map((a) => {
      const k = sentKey(row.id, a.idx);
      const tip = `${a.option.model ?? ""}${a.fails.length ? `. ${failText(a.fails)}` : ""}`;
      return `<label title="${esc(tip)}"><input type="checkbox" data-rfqalso="${esc(k)}"${state.rfqAlso.has(k) ? " checked" : ""}> ${esc(a.name)}${a.fails.length ? ` <span class="muted">(${esc(lcFirst(failText(a.fails)))})</span>` : ""}${state.sent[k] !== undefined ? ' <span class="muted">sent</span>' : ""}</label>`;
    })
    .join('<span class="muted"> · </span>')}</div>`;
}
const altDraft = (g) =>
  g.integ
    ? integrationDraft(g, { name: partName, quoteWeeks: DATA.critical_path.assumptions.rfq_weeks[1], partsBy: wkRange(RES.schedule.partsDelivered), phases: phaseWords() })
    : rfqDraft(g, g.lines.map((l) => l.row.id), { name: partName, quoteWeeks: DATA.critical_path.assumptions.rfq_weeks[0] });
const altSubject = (g) => state.rfqEdits[g.name]?.subject ?? altDraft(g).subject;
const altBody = (g) => state.rfqEdits[g.name]?.body ?? altDraft(g).body;
/** A competing vendor's email: its own option's model, part number and asks; no Items list. */
function altPanelHtml(g, stepper) {
  if (g.integ) return integPanelHtml(g, stepper);
  const ed = state.rfqEdits[g.name] ?? {};
  const items = g.lines.map((l) => `${l.row.id} ${qtyName(l.row)}`).join(", ");
  const plan = g.lines.map((l) => vendorName(RES.rows.find((r) => r.id === l.row.id).option.vendor, OVR.order_vendors?.rules));
  const sent = g.lines.every((l) => state.sent[sentKey(l.row.id, l.row.optIndex)] !== undefined);
  return `<div class="dr-head"><div><h2 id="dr-title">Send RFQ: ${esc(g.name)}</h2><small>Competing quote · ${esc(items)}</small></div><button type="button" class="btn" data-qclose>Close</button></div>
    <div class="rf">
      ${stepper}
      <p class="rf-more">A competing quote: ${esc(g.name)} quotes its own model for ${g.lines.length > 1 ? "these items" : "this item"}. The plan stays with ${esc([...new Set(plan)].join(" and "))} until you pick a quote.</p>
      <label class="rf-f"><span>To</span><span class="rf-to"><input type="email" name="altto" value="${esc(ed.to ?? "")}" placeholder="Vendor's sales email (not in the BOM)">${link(g.url, "Vendor page ↗")}</span></label>
      <label class="rf-f"><span>Subject</span><input type="text" name="altsubj" value="${esc(altSubject(g))}"></label>
      <label class="rf-f"><span>Body</span><textarea name="altbody" rows="16">${esc(altBody(g))}</textarea></label>
      <div class="rf-f"><span>Attach</span><span><button type="button" class="link" data-altcsv>${esc(slug(g.name))}-rfq.csv</button> <span class="muted">· the items with quantities and this vendor's models, plus our reference (no budget figures)</span></span></div>
      <div class="rf-foot"><span class="muted">${esc(state.rfqNote)}</span><span class="mv-btns"><button type="button" class="btn" data-altcopy>Copy</button><button type="button" class="btn primary" data-altsend>${sent ? "Send again" : "Send RFQ"}</button></span></div>
    </div>`;
}
async function sendAlt(btn) {
  const { g } = curStep();
  const body = altBody(g);
  const url = `mailto:${encodeURIComponent((state.rfqEdits[g.name]?.to ?? "").trim())}?subject=${encodeURIComponent(altSubject(g))}&body=${encodeURIComponent(body)}`;
  window.__lastMailto = url; // read by automated checks
  const a = document.createElement("a");
  a.href = url;
  a.click();
  const long = url.length > 1800;
  const copied = long && (await copyText(btn, body));
  for (const l of g.lines) state.sent[sentKey(l.row.id, l.row.optIndex)] = 0;
  if (g.integ) state.integSent.add(g.n);
  state.rfqNote = `Marked as sent to ${g.name} at week 0.${long ? (copied ? " Body copied: paste it if your mail app cut it short." : " The body is long: use Copy if your mail app cut it short.") : ""}`;
  nextStep(g.name);
  writeHash();
  render();
}
/** From the alternatives table: one email per ticked vendor for this item (the plan's in its usual panel). */
function openItemRfq(id, btn) {
  const r = RES.rows.find((x) => x.id === id);
  const g = rfqGroupOf(id);
  const planOn = !!g && state.altReq.has(r.optIndex);
  const alts = new Set(altOptions(r, OVR, RULES).map((a) => a.idx));
  state.quote = null;
  state.alt = null;
  state.move = null;
  state.rfq = planOn ? g.key : null;
  state.rfqLines = new Set(planOn ? linkedIds(id, g, OVR.pick_links?.pairs) : []);
  state.rfqOff = new Set();
  state.rfqTo = "";
  state.rfqSubject = null;
  state.rfqBody = null;
  state.rfqNote = "";
  state.rfqItemsOpen = false;
  state.rfqMode = "item";
  state.rfqAlso = new Set([...state.altReq].filter((i) => alts.has(i)).map((i) => sentKey(id, i)));
  state.rfqStep = 0;
  state.rfqEdits = {};
  state.rfqDone = new Set();
  opener = btn;
  writeHash();
  renderDrawer();
  $("#drawer [name=rfqto], #drawer [name=altto]")?.focus();
}

/** Status of a vendor's RFQ for its row: not sent, some lines sent, or all sent. */
function vendorSent(g) {
  const st = sentStatus(g, state.sent);
  return st.all ? `Sent · reply due week ${span(DATA.critical_path.assumptions.rfq_weeks)}` : st.sent ? `${st.sent} of ${st.total} lines sent` : "";
}

async function copyText(btn, text) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.append(ta);
    ta.select();
    ok = document.execCommand("copy");
    ta.remove();
  }
  window.__copyOk = ok; // read by automated checks
  const was = btn.textContent;
  btn.textContent = ok ? "Copied" : "Copy failed";
  setTimeout(() => (btn.textContent = was), 1500);
  return ok;
}

function exportOrderCsv(groups, filename) {
  const head = ["action", "send_to_or_buy_from", "order_by_week", "line_id", "part", "vendor", "model", "part_number", "qty", "unit_low_usd", "unit_high_usd", "total_low_usd", "total_high_usd", "lead_low_wk", "lead_high_wk", "confirm_in_writing", "buy_url"];
  const n = (v) => String(Math.round(v * 100) / 100);
  const body = groups.flatMap((g) =>
    g.lines.map(({ row, orderBy, asks }) => [
      row.path === "rfq" ? "Send RFQ" : PATH_LABEL[row.path], g.name, orderBy, row.id, partName(row), row.option.vendor, row.option.model, row.option.part_number, row.qty,
      n(row.unit.low), n(row.unit.high), n(row.ext.low), n(row.ext.high), row.lead.low, row.lead.high, asks.join("; "), row.option.purchase_url,
    ]),
  );
  download([head, ...body], filename);
}

/** Save rows as a CSV file (UTF-8 with BOM so Excel reads it). */
function download(table, filename) {
  const cell = (v) => {
    const s = String(v ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = table.map((row) => row.map(cell).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([`﻿${csv}\r\n`], { type: "text/csv;charset=utf-8" }));
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  window.__lastCsv = csv; // read by automated checks
}

// ---------- suppliers ----------
// Same look as the BOM rows: a name, one grey line of context, one muted number on the right. Details on click.
let SUP_MOVES = []; // suggested moves on screen, in display order
const pctText = (x) => (x < 0.01 ? "&lt;1%" : `${Math.round(x * 100)}%`);
const idList = (ids) => (ids.length > 1 ? `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}` : ids[0]);
const lcFirst = (t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const qtyName = (row) => `${shortName(row, COV_CFG)}${row.qty > 1 ? ` ×${row.qty}` : ""}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

function costText(d) {
  const t = delta(d);
  if (t === "no cost change") return "same cost";
  if (t.includes(" to +")) return `${t} in cost`;
  return t.startsWith("+") ? `adds ${t.slice(1)}` : `saves ${t.slice(1)}`;
}
const goSame = (m) => m.goLive.after.low === m.goLive.before.low && m.goLive.after.high === m.goLive.before.high;
const goText = (m) => (goSame(m) ? "same go-live" : `go-live week ${m.goLive.after.low}-${m.goLive.after.high} (now ${m.goLive.before.low}-${m.goLive.before.high})`);
const cap = (t) => t[0].toUpperCase() + t.slice(1);

/** One grey sentence: cost and go-live, then the main catch. */
function moveSentence(m) {
  const head = costText(m.cost) === "same cost" && goSame(m) ? "Same cost and go-live." : `${cap(costText(m.cost))}; ${goText(m)}.`;
  const lost = [...new Set(m.lines.filter((l) => m.moving.includes(l.id)).flatMap((l) => l.lost))];
  let catchText = "";
  if (m.dependence) catchText = `${m.to} would hold ${pctText(m.toShare.after)} of spend.`;
  else if (lost.length) catchText = `Not confirmed in writing by ${m.to}: ${lcFirst(lost[0])}${lost.length > 1 ? `, and ${lost.length - 1} more` : ""}.`;
  else if (!m.removes) catchText = `${m.from} stays on the order for ${plural(m.fromLeft, "other line")}.`;
  return `${head} ${catchText}`.trim();
}
const moveTag = (m) => (m.dependence ? '<span class="otag">More dependence</span>' : m.conditional ? '<span class="otag">Conditional</span>' : "");

function moveRow(m, i) {
  return `<button type="button" class="sr" data-mvopen="${i}">
    <span class="sr-l1"><span class="sr-name">${esc(m.from)} → ${esc(m.to)}</span>${moveTag(m)}<span class="sr-num">${m.removes ? "−1 vendor" : "same vendors"}</span></span>
    <span class="sr-l2">${esc(m.lines.map((l) => qtyName(l.row)).join(", "))}</span>
    <span class="sr-l3">${esc(moveSentence(m))}</span>
  </button>`;
}

/** Companies on the order: group labels that stand for several vendors (MIXED) don't count. */
const realVendors = (res) => suppliers(res, OVR).filter((v) => !MIXED.has(v.name)).length;

function renderSuppliers() {
  SUP_MOVES = moves(DATA, OVR, state.sel, state.picks, RES);
  const drops = SUP_MOVES.map((m, i) => [m, i]).filter(([m]) => m.removes);
  // Every move that drops a vendor, taken together.
  const all = Object.assign({}, state.picks, ...drops.map(([m]) => m.picks));
  const after = compute(DATA, OVR, state.sel, all);
  const before = realVendors(RES);
  const g0 = RES.schedule.goLive;
  const g1 = after.schedule.goLive;
  const cost = delta(sub(after.totals.parts, RES.totals.parts));
  const cond = drops.filter(([m]) => m.conditional).length;
  const summary = drops.length
    ? `${before} vendors today → ${realVendors(after)} if you take all ${drops.length} moves · ${cost === "no cost change" ? "same cost" : cost} · go-live ${g1.low === g0.low && g1.high === g0.high ? "same" : `week ${g1.low}-${g1.high}`} · ${cond} of ${drops.length} need written confirmation first`
    : `${before} vendors · no line can move to a vendor already on the order`;
  const quoted = drops.filter(([m]) => m.lines.some((l) => l.row.path === "rfq"));
  const catalog = drops.filter(([m]) => !m.lines.some((l) => l.row.path === "rfq"));
  const lm = state.lastMove;
  const moved = lm
    ? `<div class="moved">Moved ${esc(idList(lm.ids))} to ${esc(lm.to)}${lm.removes ? `; ${esc(lm.from)} is off the order` : ""}. The BOM, order plan and totals now use ${esc(lm.to)}. <button type="button" class="link" data-moveundo>Undo</button></div>`
    : "";
  $("#v-suppliers").innerHTML = `
    <p class="sup-sum">${esc(summary)}</p>
    ${moved}
    <section class="b-card">
      <div class="b-ghead"><h2>Quoted vendors (RFQ)</h2><span class="sr-num">${quoted.length}</span></div>
      <p class="sup-note">Each move puts a vendor's lines with a vendor already on the order, using an option that passes the food rules. Open one to choose which lines to move.</p>
      ${quoted.length ? quoted.map(([m, i]) => moveRow(m, i)).join("") : '<p class="sup-note">None left.</p>'}
    </section>
    <section class="b-card">
      <div class="b-ghead"><button type="button" class="fv-toggle" data-fvcat aria-expanded="${state.fvCat}"><span class="chev" aria-hidden="true">${state.fvCat ? "▾" : "▸"}</span><h2>Small catalog buys</h2></button><span class="sr-num">${catalog.length}</span></div>
      ${state.fvCat ? (catalog.length ? catalog.map(([m, i]) => moveRow(m, i)).join("") : '<p class="sup-note">None left.</p>') : ""}
    </section>
    <p class="foot">Parts vendors only (integration is quoted separately). Only moves that take a vendor off the order are listed. Each is scored by rerunning the plan with those lines picked from the other vendor. Bundle discounts are not assumed: ask for them in the RFQ. Vendor spend, share and slack are on the Order plan rows.</p>`;
}

// ---------- move side panel ----------
const curMove = () => SUP_MOVES.find((m) => m.key === state.move);
function movePanelHtml(m) {
  const blocks = linkGroups(m, OVR);
  const ticked = m.lines.filter((l) => !state.mvOff.has(l.id)).map((l) => l.id);
  const s = scoreMove(DATA, OVR, state.sel, state.picks, RES, m, ticked);
  const after = compute(DATA, OVR, state.sel, m.picks); // every line moved: the proposed price and lead
  const first = blocks[0].map((l) => lcFirst(shortName(l.row, COV_CFG)))[0];
  const title = `Move ${first}${m.lines.length > 1 ? ` and ${plural(m.lines.length - 1, "more line")}` : ""} to ${m.to}`;
  const table = (l) => {
    const now = l.row;
    const nx = after.rows.find((x) => x.id === l.id);
    const rows = [
      ["Model", esc(now.option.model), esc(l.option.model)],
      ["Price", range(now.ext), range(nx.ext)],
      ["Lead time", weeks(now.lead), weeks(nx.lead)],
      ["Food rules", ruleChips(foodRules(now.option, now.line.food_exposure), true) || "–", ruleChips(foodRules(l.option, now.line.food_exposure), true) || "–"],
      ["Why", esc(now.option.why ?? ""), esc(l.option.why ?? "") + (l.lost.length ? `<span class="mvl">Not confirmed in writing: ${esc(l.lost.join("; "))}</span>` : "")],
    ];
    return `<table class="mvt"><caption>${esc(l.id)} ${esc(qtyName(now))}</caption><thead><tr><th></th><th>Now: ${esc(m.from)}</th><th>Proposed: ${esc(m.to)}</th></tr></thead><tbody>${rows.map(([k, a, b]) => `<tr><th>${k}</th><td>${a}</td><td>${b}</td></tr>`).join("")}</tbody></table>`;
  };
  const blockHtml = (b) => {
    const ids = b.map((l) => l.id);
    const on = !ids.some((id) => state.mvOff.has(id));
    return `<section class="mvb${on ? "" : " off"}">
      <label class="mvb-h"><input type="checkbox" data-mvtick="${esc(ids.join(","))}"${on ? " checked" : ""}> <b>${esc(b.map((l) => qtyName(l.row)).join(" + "))}</b>${b.length > 1 ? '<span class="muted">move together</span>' : ""}</label>
      ${b.map(table).join("")}
    </section>`;
  };
  const leaves = s.removes ? `${m.from} leaves the order` : `${m.from} stays on the order (${plural(s.fromLeft, "line")})`;
  const foot = ticked.length
    ? `Moving ${s.moving.length} of ${m.lines.length} · ${leaves} · ${cap(costText(s.cost))} · ${goSame(s) ? "Same go-live" : cap(goText(s))}`
    : "Tick at least one line to move";
  return `<div class="dr-head"><div><h2 id="dr-title">${esc(title)}</h2><small>${esc(moveSentence(m))}</small></div><button type="button" class="btn" data-qclose>Close</button></div>
    ${blocks.map(blockHtml).join("")}
    <div class="mv-foot"><span>${esc(foot)}</span><span class="mv-btns"><button type="button" class="btn ghost" data-qclose>Cancel</button><button type="button" class="btn primary" data-mvapply${ticked.length ? "" : " disabled"}>Apply</button></span></div>`;
}

function applyMove() {
  const m = curMove();
  const ticked = m.lines.filter((l) => !state.mvOff.has(l.id)).map((l) => l.id);
  const s = scoreMove(DATA, OVR, state.sel, state.picks, RES, m, ticked);
  state.lastMove = { to: m.to, from: m.from, ids: s.moving, removes: s.removes, prev: { ...state.picks } };
  state.picks = { ...s.picks };
  state.move = null;
  state.mvOff = new Set();
  writeHash();
  render();
  window.scrollTo({ top: 0 });
}

function exportSuppliersCsv() {
  const list = suppliers(RES, OVR);
  const head = ["vendor", "how_bought", "lines", "line_ids", "spend_low_usd", "spend_high_usd", "share_of_parts_pct", "can_slip_fast_wk", "can_slip_slow_wk", "tightest_line", "no_backup_lines", "could_also_supply"];
  const n = (v) => String(Math.round(v * 100) / 100);
  const body = list.map((v) => [
    v.name, v.paths.map((p) => PATH_LABEL[p]).join("; "), v.rows.length, v.rows.map((x) => x.id).join(" "), n(v.total.low), n(v.total.high), n(v.share * 100),
    v.slack?.low ?? "", v.slack?.high ?? "", v.setBy?.id ?? "", v.noBackup.join(" "),
    SUP_MOVES.filter((m) => m.to === v.name).map((m) => `${m.lines.map((l) => l.id).join(" ")} from ${m.from}${m.removes ? " (drops that vendor)" : ""}`).join("; "),
  ]);
  download([head, ...body], "cheese-line-suppliers.csv");
}

// ---------- integration (services quoted apart from the parts) ----------
/** The schedule after the parts: each phase's start and end week per case (model.js schedule()). */
function phaseList() {
  const a = DATA.critical_path.assumptions;
  const s = RES.schedule;
  const at = (f) => ({ low: f(s.low), high: f(s.high) });
  return [
    { label: "Parts arriving", dur: null, start: at(() => 0), end: at((c) => c.lastDelivery) },
    { label: "Assembly and debug", dur: a.assembly_debug_weeks, start: at((c) => c.lastDelivery), end: at((c) => c.assemblyEnd) },
    { label: "Factory acceptance test (FAT)", short: "Factory test (FAT)", dur: a.fat_weeks, start: at((c) => c.fatStart), end: at((c) => c.fatEnd) },
    { label: "Ship and install", dur: a.ship_install_weeks, start: at((c) => c.fatEnd), end: at((c) => c.shipEnd) },
    { label: "Site acceptance test (SAT)", short: "Site test (SAT)", dur: a.sat_weeks, start: at((c) => c.shipEnd), end: at((c) => c.goLive), last: true },
  ];
}
/** The phases after the parts, as words for the integrator RFQ: "assembly and debug 4-8 weeks", ... */
const phaseWords = () => [...phaseList().slice(1).map((p) => `${lcFirst(p.label)} ${span(p.dur)} weeks`), `go-live by week ${wkRange(RES.schedule.goLive)}`];

/** One integrator RFQ per integrator asked: the same services lines, a placeholder name the buyer fills in. */
const integGroups = () => Array.from({ length: state.integN }, (_, n) => ({ ...INTEG, key: `integ:${n}`, name: `Integrator ${n + 1}`, integ: true, n }));
const integStatus = () => (state.integSent.size ? `Sent to ${state.integSent.size} of ${state.integN} · replies due week ${span(DATA.critical_path.assumptions.rfq_weeks)}` : "Not sent yet · needed at week 0");

function openIntegRfq(btn) {
  state.quote = null;
  state.alt = null;
  state.move = null;
  state.rfq = null;
  state.rfqMode = "integ";
  state.rfqLines = new Set();
  state.rfqAlso = new Set();
  state.rfqEdits = {};
  state.rfqDone = new Set([...state.integSent].map((n) => `Integrator ${n + 1}`));
  const next = integGroups().findIndex((g) => !state.integSent.has(g.n));
  state.rfqStep = next >= 0 ? next : 0;
  state.rfqNote = "";
  opener = btn;
  writeHash();
  renderDrawer();
  $("#drawer [name=altto]")?.focus();
}

/** Send RFQ panel for one integrator: To, subject and body per integrator, the services packet and the parts list. */
function integPanelHtml(g, stepper) {
  const ed = state.rfqEdits[g.name] ?? {};
  const sent = state.integSent.has(g.n);
  return `<div class="dr-head"><div><h2 id="dr-title">Send RFQ: ${esc(g.name)}</h2><small>Integration · ${plural(g.lines.length, "service line")} · one turnkey quote${sent ? " · sent" : ""}</small></div><button type="button" class="btn" data-qclose>Close</button></div>
    <div class="rf">
      ${stepper}
      <p class="rf-more">The same RFQ goes to each integrator, so the turnkey totals compare like for like. The BOM names no integrators: fill in each email's To and the greeting.</p>
      <label class="rf-f"><span>To</span><span class="rf-to"><input type="email" name="altto" value="${esc(ed.to ?? "")}" placeholder="Integrator's sales email"></span></label>
      <label class="rf-f"><span>Subject</span><input type="text" name="altsubj" value="${esc(altSubject(g))}"></label>
      <label class="rf-f"><span>Body</span><textarea name="altbody" rows="18">${esc(altBody(g))}</textarea></label>
      <div class="rf-f"><span>Attach</span><span><button type="button" class="link" data-altcsv>${esc(slug(g.name))}-rfq.csv</button> <span class="muted">· the services lines and their scope</span><br><button type="button" class="link" data-integparts>cheese-line-parts-list.csv</button> <span class="muted">· the parts we buy, with vendor, model and quantity (no budget figures)</span></span></div>
      <div class="rf-foot"><span class="muted">${esc(state.rfqNote)}</span><span class="mv-btns"><button type="button" class="btn" data-altcopy>Copy</button><button type="button" class="btn primary" data-altsend>${sent ? "Send again" : "Send RFQ"}</button></span></div>
    </div>`;
}

/** Review quotes: the integrator RFQ as one waiting row. */
function integWaitRow() {
  if (!INTEG.lines.length) return "";
  const items = INTEG.lines.map((l) => `${l.row.id} ${partName(l.row)}`).join(" · ");
  const st = state.integSent.size ? `Sent to ${state.integSent.size} of ${state.integN} integrators<small>reply due week ${span(DATA.critical_path.assumptions.rfq_weeks)}</small>` : `Not sent yet<small>${whenText(0)} · Integration tab</small>`;
  return `<tr class="row"><td class="c-part"><div class="nm">Integrators (integration services)</div><div class="vendor clamp" title="${esc(items)}">${esc(items)}</div></td><td class="c-price"><span class="lb">Budget </span><b>${range(INTEG.total)}</b></td><td class="c-st"><span class="lb">Status </span>${st}</td></tr>`;
}

function renderIntegration() {
  const sch = RES.schedule;
  const max = Math.max(8, Math.ceil((sch.goLive.high + 1) / 8) * 8);
  const pos = (a, b) => `left:${((a / max) * 100).toFixed(2)}%;width:${(((b - a) / max) * 100).toFixed(2)}%`;
  const rows = INTEG.lines
    .map(({ row }) => `<div class="vl"><span class="b-id">${esc(row.id)}</span><div class="b-part">${esc(shortName(row, COV_CFG))}<span class="b-pu">${esc(row.line.purpose ?? "")}</span>${basisNote(`Price, ${esc(lcFirst(tierLabel(row.option)))}`, priceWhy(row.option))}</div><span class="sr-num">${range(row.ext)}<small class="ig-tier">${esc(tierLabel(row.option))}</small></span></div>`)
    .join("");
  const seg = [2, 3].map((n) => `<button type="button" data-integn="${n}" aria-pressed="${state.integN === n}">${n}</button>`).join("");
  const tl = phaseList()
    .map((p) => `<div class="tl-r"><span class="tl-l" title="${esc(p.label)}">${esc(p.short ?? p.label)}${p.dur ? `<small>${span(p.dur)} wk</small>` : ""}</span><span class="tl-t" aria-hidden="true"><i class="tl-f" style="${pos(p.start.low, p.end.low)}"></i><i class="tl-s" style="${pos(p.start.high, p.end.high)}"></i></span><span class="tl-w">${p.last ? "go-live" : "ends"} week ${wkRange(p.end)}</span></div>`)
    .join("");
  const ticks = Array.from({ length: max / 8 + 1 }, (_, i) => `<span style="left:${((i * 8) / max) * 100}%">${i * 8}</span>`).join("");
  $("#v-integration").innerHTML = `
    <section class="b-card">
      <div class="b-ghead"><h2>Services</h2><span class="gsum">${range(INTEG.total)}</span></div>
      ${rows || '<p class="sup-note">No services lines.</p>'}
    </section>
    <section class="b-card">
      <div class="b-ghead"><h2>Choose an integrator</h2></div>
      <p class="sup-note">Send one RFQ covering all ${plural(INTEG.lines.length, "line")} to two or three integrators and compare their turnkey totals. The BOM names no integrators, so each email starts with a blank To and a placeholder greeting.</p>
      <div class="ig-ask"><span class="muted">Integrators to ask</span><span class="seg" role="group" aria-label="Integrators to ask">${seg}</span><button type="button" class="btn${state.integSent.size === state.integN ? "" : " primary"}" data-integrfq>${state.integSent.size === state.integN ? "Sent ✓" : `Send RFQ to ${state.integN} integrators`}</button><span class="muted">${esc(integStatus())}</span></div>
    </section>
    <section class="b-card">
      <div class="b-ghead"><h2>Schedule</h2></div>
      <p class="sup-note">Parts delivered by week ${wkRange(sch.partsDelivered)}, then integration: go-live week ${wkRange(sch.goLive)}.</p>
      <div class="tl-key"><span><i class="tl-sw f"></i>Fast case</span><span><i class="tl-sw s"></i>Slow case</span></div>
      <div class="tl">${tl}<div class="tl-r tl-ax" aria-hidden="true"><span></span><span class="tl-ticks">${ticks}</span><span></span></div></div>
      <p class="sup-note">Week 0 is the go-ahead. Engineering (SV-02) runs alongside the parts and isn't counted in these dates.</p>
    </section>
    <p class="foot">Prices are budget ranges in USD built from rate estimates, not quotes. The phase lengths come from the lead-time basis; go-live is the end of the SAT. Export CSV (top right) saves this tab.</p>`;
  markMore($("#v-integration"));
}

function exportIntegrationCsv() {
  const n = (v) => String(Math.round(v * 100) / 100);
  const head = ["kind", "id", "name", "detail", "low_usd", "high_usd", "fast_start_wk", "fast_end_wk", "slow_start_wk", "slow_end_wk", "sent"];
  const lines = INTEG.lines.map(({ row }) => ["service", row.id, partName(row), row.option.model, n(row.ext.low), n(row.ext.high), "", "", "", "", state.sent[sentKey(row.id, row.optIndex)] !== undefined ? "yes" : ""]);
  const phases = phaseList().map((p, i) => ["phase", i + 1, p.label, p.dur ? `${span(p.dur)} wk` : "", "", "", p.start.low, p.end.low, p.start.high, p.end.high, ""]);
  const asked = integGroups().map((g) => ["integrator", g.n + 1, g.name, "fill in the name and email", "", "", "", "", "", "", state.integSent.has(g.n) ? "yes" : ""]);
  download([head, ...lines, ...phases, ...asked], "cheese-line-integration.csv");
}

/** Parts list for the integrator RFQ: every bought part with vendor, model and quantity, no budget figures. */
function exportPartsList() {
  const head = ["our_ref", "station", "part", "vendor", "model", "part_number", "qty"];
  const body = RES.rows.filter((r) => isPart(r) && r.qty > 0).map((r) => [r.id, r.station, partName(r), r.option.vendor, r.option.model, r.option.part_number, r.qty]);
  download([head, ...body], "cheese-line-parts-list.csv");
}

// ---------- quotes (sample replies) ----------
const sampleItem = (id) => SQ?.items.find((x) => x.line === id);
const usd = (v) => `$${Math.round(v).toLocaleString("en-US")}`;
const ANSWER = {
  yes: { st: "confirmed", text: "Yes" },
  conditional: { st: "vendor_must_confirm", text: "Yes, with paid add-on" },
  partial: { st: "not_checked", text: "Partly" },
  silent: { st: "not_checked", text: "Not answered" },
  no: { st: "fails", text: "No" },
};
const answerChip = (a) => {
  const s = STATUS[ANSWER[a.status].st];
  return `<span class="rule ${s.cls}">${s.icon}${ANSWER[a.status].text}</span>`;
};
/** True when the last payment waits for the line to run at our plant. */
const finalAfterSite = (q) => /after (installation|our site|site|SAT)/i.test(q.payment.at(-1).when);

/** BOM tag on a line with sample quotes: opens the comparison. */
function quoteTag(id) {
  const item = sampleItem(id);
  if (!item) return "";
  const acc = state.acc[id];
  return ` <button type="button" class="tag qtag${acc !== undefined ? " done" : ""}" data-quote="${esc(id)}">${acc !== undefined ? "PO drafted" : `${item.quotes.length} quotes back (sample)`} →</button>`;
}

/** Scores for one item, against the plan without any pick on that line (so every quote has the same baseline). */
function quoteScores(item) {
  const picks = { ...state.picks };
  delete picks[item.line];
  const scores = scoreQuotes(DATA, OVR, state.sel, picks, item, SQ.requirements);
  return { scores, best: suggest(scores), plan: compute(DATA, OVR, state.sel, picks) };
}

function renderQuotes() {
  const a = DATA.critical_path.assumptions;
  const span = (x) => `${x[0]}-${x[1]}`;
  const ids = new Set(SQ.items.map((x) => x.line));
  const waiting = PLAN.rfq.groups.filter((g) => !g.lines.some((l) => ids.has(l.row.id)));
  // Same row style as the BOM: ID and name, one grey line, one muted number on the right.
  const ready = SQ.items
    .map((item) => {
      const row = RES.rows.find((r) => r.id === item.line);
      const acc = state.acc[item.line];
      const { scores, best } = quoteScores(item);
      const lo = Math.min(...scores.map((s) => s.comparable.low));
      const hi = Math.max(...scores.map((s) => s.comparable.high));
      const over = (s) => s.comparable.high - row.ext.high;
      const verdict =
        acc !== undefined
          ? `Accepted: ${item.quotes[acc].vendor}. The purchase order draft is in the comparison.`
          : best >= 0
            ? `Suggested: ${item.quotes[best].vendor} at ${range(scores[best].comparable)} all-in${over(scores[best]) > 0 ? `, ${money(over(scores[best]))} over the ${range(row.ext)} budget` : `, within the ${range(row.ext)} budget`}.`
            : "No quote is firm and meets every requirement yet.";
      const crit = RES.schedule.high.items.find((x) => x.id === row.id)?.float === 0;
      return `<button type="button" class="qr" data-quote="${esc(item.line)}">
        <span class="b-id">${esc(row.id)}</span>
        <span class="qr-main"><span class="qr-l1"><span class="qr-name">${esc(shortName(row, COV_CFG))}</span>${crit ? '<span class="otag">Sets go-live</span>' : ""}</span><span class="b-pu">${esc(row.line.purpose ?? "")}</span><span class="qr-l3">${esc(verdict)}</span></span>
        <span class="sr-num">${item.quotes.length} quotes · ${range({ low: lo, high: hi })}</span>
      </button>`;
    })
    .join("");
  const rows = waiting
    .map((g) => {
      const items = g.lines.map((l) => `${l.row.id} ${partName(l.row)}`).join(" · ");
      // Items with competing quotes out: every vendor asked, the plan's included.
      const awaiting = g.lines
        .map((l) => [l.row, sentOptions(l.row.id, state.sent)])
        .filter(([row, opts]) => opts.some((i) => i !== row.optIndex))
        .map(([row, opts]) => `<small class="await">${esc(row.id)} ${esc(shortName(row, COV_CFG))}: awaiting ${plural(opts.length, "quote")}</small>`)
        .join("");
      return `<tr class="row"><td class="c-part"><div class="nm">${esc(g.name)}</div><div class="vendor clamp" title="${esc(items)}">${esc(items)}</div></td><td class="c-price"><span class="lb">Budget </span><b>${range(g.total)}</b></td><td class="c-st"><span class="lb">Status </span>${sentStatus(g, state.sent).all ? `Sent<small>reply due week ${span(a.rfq_weeks)}</small>` : sentStatus(g, state.sent).sent ? `${vendorSent(g)}<small>${whenText(g.orderBy)}</small>` : `Not sent yet<small>${whenText(g.orderBy)}</small>`}${awaiting}</td></tr>`;
    })
    .join("") + integWaitRow();
  $("#v-quotes").innerHTML = `
    <p class="sample"><b>Sample data.</b> ${esc(SQ.note)}</p>
    <section class="b-card"><div class="b-ghead"><h2>Ready to compare</h2><span class="sr-num">${SQ.items.length}</span></div>${ready}</section>
    <h2>Waiting for replies <small>quotes due week ${span(a.rfq_weeks)}</small></h2>
    <table class="bom wait">
      <thead><tr><th class="c-part">Vendor and items</th><th class="c-price">Budget</th><th class="c-st">Status</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="foot">How quotes are compared: the comparable total adds everything the quote leaves out (our estimate) and any paid add-on needed to meet a requirement, and subtracts BOM lines the quote makes unnecessary. Go-live is recalculated with each quote's lead time plus shipping.</p>`;
}

// ---------- "How this was made" panel ----------
/** Where AI was used and why (wording approved by the author; shown as written). */
const AI_USE = [
  ["Turning the design into a parts list.", "I gave AI my process description, my Part 1 document and the line diagram, and had it draft the full bill of materials, station by station. I then checked the list against the diagram to make sure every box was covered."],
  ["Checking parts against the brief's rules.", "I asked AI to check each part against the food requirements (food safe, IP67, 36-40 °F), including how they apply to passive parts like suction cups and trays. Anything not confirmed in writing is marked \"vendor must confirm\" rather than assumed."],
  ["Finding vendors, costs and lead times.", "I used AI with web search to find vendors and alternatives for each item, with cost and lead-time estimates. Each number is labelled with its basis (published, benchmark or judgment) and has a written rationale."],
  ["Verifying against stale information.", "I ran my own searches to check results, and treated the AI's sources as leads, not facts. Claims that didn't hold up when the page was opened were dropped. When I found outdated lead times, I had every alternative re-researched."],
  ["Laying out options; I made the calls.", "AI surfaced the trade-offs, such as a fixed cracker unit versus a SCARA robot, or Siemens versus Rockwell controls. I chose the recommendation, and the page shows these as design choices the reader can change."],
  ["Keeping the math out of the AI's hands.", "Totals, schedules and the effect of each choice are computed by code and checked by tests, not written by the AI, so the numbers stay consistent as choices change."],
  ["Learning the procurement workflow.", "I used AI to understand how a buyer actually works: RFQs, purchase orders, factory and site acceptance tests, competing bids. That shaped the page, for example keeping integration services separate from the bill of materials."],
  ["Building the webpage.", "I used AI as a coding tool to build the page and kept iterating on the design to make it intuitive for a buyer. The sample quotes are clearly labelled as invented; no vendor was contacted."],
];
/** An assumption as a reader sees it: the research's working asides in brackets are left out. */
const plainAssumption = (t) => t.replace(/\s*\((?:caterer question|already priced)[^)]*\)/g, "");

function notesHtml() {
  const list = (xs) => `<ul class="nt-list">${xs.map((x) => `<li>${x}</li>`).join("")}</ul>`;
  const choices = DATA.scenarios.map((sc) => {
    const d = sc.options.find((o) => o.id === sc.default);
    return `${esc(OVR.decision_labels?.[sc.id] ?? sc.question)}: ${esc(lcFirst(d.label))}`;
  });
  const closing = OVR.honesty_note
    ? `${esc(OVR.honesty_note)} The sample quotes on Review quotes are invented; no vendor was contacted.`
    : "All prices are budget estimates, not quotes. The sample quotes on Review quotes are invented; no vendor was contacted.";
  return `<div class="dr-head"><div><h2 id="dr-title">How this was made</h2><small>Where AI was used, what the numbers assume, and what the plant supplies</small></div><button type="button" class="btn" data-qclose>Close</button></div>
    <div class="nt">
      <h3>How I used AI</h3>
      ${list(AI_USE.map(([lead, text]) => `<b>${esc(lead)}</b> ${esc(text)}`))}
      <h3>Assumptions behind the numbers</h3>
      ${list((DATA.meta.assumptions ?? []).map((a) => esc(plainAssumption(a))))}
      <p class="nt-sub">Design choices in the default plan; each can be changed on the bill of materials:</p>
      ${list(choices)}
      <h3>Not in this BOM: supplied by the plant</h3>
      ${list((OVR.not_in_bom?.items ?? []).map(esc))}
      <p class="nt-foot">${closing}</p>
    </div>`;
}

// ---------- side panel ----------
let opener = null; // button that opened the panel, focused again on close
function openQuote(id, btn) {
  if (state.quote !== id) state.cf = null;
  state.quote = id;
  opener = btn;
  writeHash();
  renderDrawer();
  $("#drawer [data-qclose]")?.focus();
}
function openAlt(id, btn) {
  state.quote = null;
  state.alt = id;
  opener = btn;
  writeHash();
  renderDrawer();
  $("#drawer [data-qclose]")?.focus();
}
/** Close the side panel, whichever it shows. */
function closeQuote() {
  if (state.notes) {
    state.notes = false;
    writeHash();
    renderDrawer();
    if (opener?.isConnected) opener.focus();
    return;
  }
  if (state.rfq || state.rfqMode) {
    state.rfq = null;
    state.rfqMode = null;
    writeHash();
    renderDrawer();
    if (opener?.isConnected) opener.focus();
    return;
  }
  if (state.move) {
    state.move = null;
    state.mvOff = new Set();
    writeHash();
    renderDrawer();
    if (opener?.isConnected) opener.focus();
    return;
  }
  if (state.alt) {
    const id = state.alt;
    state.alt = null;
    writeHash();
    renderDrawer();
    // A pick re-renders the row, so the opening button may be a new element.
    (opener?.isConnected ? opener : document.querySelector(`[data-alt="${id}"]`))?.focus();
    return;
  }
  if (!state.quote) return;
  state.quote = null;
  state.cf = null;
  writeHash();
  renderDrawer();
  if (opener?.isConnected) opener.focus();
}
function acceptQuote(i) {
  const item = sampleItem(state.quote);
  state.acc[item.line] = i;
  state.rej[item.line] = (state.rej[item.line] ?? []).filter((x) => x !== i);
  state.cf = null;
  setPick(item.line, item.quotes[i].option);
  writeHash();
  render();
  $("#po")?.scrollIntoView({ block: "start", behavior: "smooth" });
}
function undoAccept() {
  const item = sampleItem(state.quote);
  delete state.acc[item.line];
  const line = DATA.lines.find((l) => l.id === item.line);
  setPick(item.line, recommendedIndex(line, OVR));
  writeHash();
  render();
}

function renderDrawer() {
  const dr = $("#drawer");
  if (state.notes) {
    const panel = dr.querySelector(".dr-panel");
    const wasOpen = !dr.hidden;
    const top = panel.scrollTop;
    document.body.classList.add("noscroll");
    dr.hidden = false;
    panel.innerHTML = notesHtml();
    if (wasOpen) panel.scrollTop = top;
    return;
  }
  const item = state.quote && sampleItem(state.quote);
  const alt = !item && state.alt && RES.rows.find((r) => r.id === state.alt);
  const mv = !item && !alt && state.move && state.view === "suppliers" && curMove();
  const rq = !item && !alt && !mv && state.rfqMode && rfqSteps().length > 0;
  document.body.classList.toggle("noscroll", !!(item || alt || mv || rq));
  if (alt || mv || rq) {
    const panel = dr.querySelector(".dr-panel");
    const top = panel.scrollTop;
    const wasOpen = !dr.hidden;
    dr.hidden = false;
    panel.innerHTML = alt ? altHtml(alt) : mv ? movePanelHtml(mv) : rfqHtml();
    if (wasOpen) panel.scrollTop = top;
    return;
  }
  if (!item) {
    dr.hidden = true;
    dr.querySelector(".dr-panel").innerHTML = "";
    return;
  }
  const panel = dr.querySelector(".dr-panel");
  const top = panel.scrollTop;
  const wasOpen = !dr.hidden;
  dr.hidden = false;
  panel.innerHTML = drawerHtml(item);
  if (wasOpen) panel.scrollTop = top;
}

function drawerHtml(item) {
  const { scores, best, plan } = quoteScores(item);
  const prow = plan.rows.find((r) => r.id === item.line);
  const budget = prow.ext;
  const g = plan.schedule.goLive;
  const acc = state.acc[item.line];
  const rej = new Set(state.rej[item.line] ?? []);
  const n = scores.length;
  const cls = (i) => [i === best && acc === undefined ? "best" : "", acc === i ? "acc" : "", rej.has(i) ? "rej" : ""].filter(Boolean).join(" ");
  const tr = (label, cell, extra = "") => `<tr${extra}><th scope="row">${label}</th>${scores.map((s, i) => `<td class="${cls(i)}">${cell(s, i)}</td>`).join("")}</tr>`;
  const G1 = ' class="g1"'; // first row of a group: a slightly darker rule instead of a section label
  const list = (xs, val) => (xs.length ? `<ul class="qx">${xs.map((x) => `<li><span>${esc(x.desc)}</span><b>${val(x)}</b></li>`).join("")}</ul>` : '<span class="muted">None</span>');
  // Green "lowest total" only among quotes that could be accepted as they stand.
  const minHigh = Math.min(...scores.filter((s) => s.eligible).map((s) => s.comparable.high));
  const minLive = Math.min(...scores.map((s) => s.goLive.high));

  const vsBudget = (c) => {
    if (c.high > budget.high) return `<span class="bad">${money(c.high - budget.high)} over the budget's top end</span>`;
    if (c.high < budget.low) return `<span class="good">below the budget range</span>`;
    return "within the budget range";
  };
  const liveCell = (s) => {
    const cmp = s.goLive.high > g.high ? "bad" : s.goLive.high < g.high ? "good" : "";
    return `<b class="${cmp}">Week ${s.goLive.low}-${s.goLive.high}</b><small>plan: week ${g.low}-${g.high}</small>`;
  };
  const head = (s, i) => {
    const q = s.quote;
    const tag = acc === i ? '<span class="tag mine">Accepted</span>' : rej.has(i) ? '<span class="tag">Rejected</span>' : i === best && acc === undefined ? '<span class="tag ok">Suggested</span>' : "";
    return `<b>${esc(q.vendor)}</b>${tag}<small>Quote ${esc(q.ref)} · received week ${q.received_week}</small>`;
  };
  const actions = (s, i) => {
    if (acc === i) return `<span class="inplan">${svg('<path d="M2.5 6.3l2.3 2.3 4.7-5"/>')}Accepted</span> <button type="button" class="link" data-qundo>Undo</button>`;
    if (rej.has(i)) return `<span class="muted">Rejected</span> <button type="button" class="link" data-qunrej="${i}">Undo</button>`;
    if (acc !== undefined) return '<span class="muted">Not chosen</span>';
    return `<div class="q-act"><button type="button" class="btn${i === best ? " primary" : ""}" data-qaccept="${i}">Accept</button><button type="button" class="btn" data-qcounter="${i}">Counter</button><button type="button" class="btn ghost" data-qreject="${i}">Reject</button></div>`;
  };

  // Suggested quote, and why the others were not.
  let sug;
  if (best >= 0) {
    const s = scores[best];
    const live = s.goLive.high === minLive ? ", and the earliest go-live" : "";
    const over = s.comparable.high - budget.high;
    const slip = s.goLive.low > g.low || s.goLive.high > g.high;
    sug = `<b>Suggested: ${esc(s.quote.vendor)}.</b> Lowest comparable total (${range(s.comparable)}) among firm quotes that meet every requirement${live}.${over > 0 ? ` It is ${money(over)} over the budget's top end, so counter on price before accepting.` : ""}${slip ? ` Its ${s.lead}-week delivery moves go-live to week ${s.goLive.low}-${s.goLive.high} (plan: week ${g.low}-${g.high}); ask for a shorter lead time when you counter.` : ""}`;
  } else sug = "<b>No quote is firm and meets every requirement.</b> Counter to get the missing answers.";
  const others = scores
    .map((s, i) => {
      if (s.eligible || i === best) return "";
      const r = [];
      if (!s.isFirm) r.push("part of the price is only a budget figure");
      if (s.unmet.length) r.push(`${s.unmet.length} requirement${s.unmet.length > 1 ? "s" : ""} not met or not answered`);
      return `<li><b>${esc(s.quote.vendor)}:</b> ${r.join("; ")}.</li>`;
    })
    .join("");
  const costlier = scores.filter((s, i) => s.eligible && i !== best).map((s) => `<li><b>${esc(s.quote.vendor)}:</b> meets every requirement but costs ${money(s.comparable.high - scores[best].comparable.high)} more${s.goLive.high > scores[best].goLive.high ? ` and moves go-live to week ${s.goLive.high}` : ""}.</li>`);

  const table = `<div class="cmp-wrap"><table class="cmp">
    <thead><tr><th scope="col" class="corner"></th>${scores.map((s, i) => `<th scope="col" class="${cls(i)}">${head(s, i)}</th>`).join("")}</tr></thead>
    <tbody>
      ${tr("Quoted price", (s) => `${list(s.quote.items, (x) => usd(x.usd))}`)}
      ${tr("Add-ons needed to meet a requirement", (s) => list(s.quote.required_options ?? [], (x) => usd(x.usd)))}
      ${tr("Budget figures (not a firm price)", (s) => list(s.quote.budgetary ?? [], (x) => range(x)))}
      ${tr("Not included <small>our estimate</small>", (s) => list(s.quote.excluded ?? [], (x) => usd(x.usd)))}
      ${tr("BOM lines it replaces", (s) => list(s.credits.map((c) => ({ desc: `${c.line}: ${c.desc}`, usd: c.usd })), (x) => `−${usd(x.usd)}`))}
      ${tr("Comparable total", (s) => `<b class="tot${s.comparable.high === minHigh ? " lowest" : ""}">${range(s.comparable)}</b><small>${vsBudget(s.comparable)} (${range(budget)})</small>`, ' class="key"')}
      ${tr("Lead time", (s) => `<b>${s.quote.lead_weeks} wk</b>${s.quote.transit_weeks ? ` + ${s.quote.transit_weeks} wk shipping` : ""}<small>${esc(s.quote.lead_note)}</small>`, G1)}
      ${tr("Go-live with this quote", liveCell, ' class="key"')}
      ${SQ.requirements.map((r, k) => tr(esc(r.label), (s) => { const a = s.quote.answers[r.key]; return `${answerChip(a)}<small>${esc(a.text)}</small>`; }, k ? "" : G1)).join("")}
      ${tr("Payment", (s) => `<ul class="qx">${s.quote.payment.map((p) => `<li><span>${p.pct}% ${esc(p.when)}</span><b>${usd((s.orderValue * p.pct) / 100)}</b></li>`).join("")}</ul>${finalAfterSite(s.quote) ? "" : '<small class="bad">Last payment is due before the machine runs at our plant</small>'}`, G1)}
      ${tr("Warranty", (s) => esc(s.quote.warranty))}
      ${tr("Factory test (FAT)", (s) => esc(s.quote.fat))}
      ${tr("Freight", (s) => esc(s.quote.freight_terms))}
      ${tr("Quote valid", (s) => `${s.quote.valid_days} days <small>to about week ${s.quote.received_week + Math.ceil(s.quote.valid_days / 7)}</small>`)}
      ${tr("Vendor's conditions", (s) => (s.quote.conditions?.length ? `<ul class="qx plain">${s.quote.conditions.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : '<span class="muted">None</span>'))}
    </tbody>
    <tfoot>${tr("Decision", actions)}</tfoot>
  </table></div>`;

  let work = "";
  if (acc !== undefined) work = poHtml(item, scores[acc]);
  else if (state.cf?.line === item.line && !rej.has(state.cf.i)) work = counterHtml(item, scores[state.cf.i]);

  return `<div class="dr-head">
      <div><h2 id="dr-title">${esc(item.line)} ${esc(partName(prow))}: compare quotes</h2><small>Budget ${range(budget)} · plan go-live week ${g.low}-${g.high} · ${n} quotes</small></div>
      <button type="button" class="btn" data-qclose aria-label="Close">Close</button>
    </div>
    <p class="sample"><b>Sample quotes, not real.</b> ${esc(SQ.note)}</p>
    <div class="qsug">${sug}${others || costlier.length ? `<ul>${costlier.join("")}${others}</ul>` : ""}</div>
    ${table}
    ${work}`;
}

// ---------- counter-offer ----------
function counterAsks(s) {
  const q = s.quote;
  // Lower-case the first letter, but leave acronyms (IP69K, NSF) alone.
  const lc = (t) => (/^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
  const asks = [
    ...(q.required_options ?? []).map((o) => ({ key: `opt-${o.for}`, text: `Include the ${lc(o.desc.split(":")[0])} within the target price`, on: true })),
    ...(q.budgetary ?? []).map((b, j) => ({ key: `bud-${j}`, text: `Give a firm price and lead time for the ${lc(b.desc.split(" (")[0])}`, on: true })),
    ...SQ.requirements.filter((r) => !MEETS.has(q.answers[r.key].status)).map((r) => ({ key: `req-${r.key}`, text: `Confirm in writing: ${lc(r.label)}`, on: true })),
    ...(q.excluded ?? []).map((x, j) => ({ key: `ex-${j}`, text: `Include ${lc(x.desc)}`, on: /install/i.test(x.desc) })),
    { key: "lead", text: "Commit to the lead time in writing, with a late-delivery penalty", on: true },
  ];
  if (!finalAfterSite(q)) asks.push({ key: "pay", text: "Hold the last payment until our site acceptance test (SAT) passes", on: true });
  if (q.valid_days < 60) asks.push({ key: "valid", text: "Hold the price for 60 days", on: true });
  if ((q.conditions ?? []).some((c) => /GBP|exchange/i.test(c))) asks.push({ key: "fx", text: "Fix the price in USD, with no exchange-rate clause", on: true });
  return asks;
}
const PAY_SAT = "30% with the order, 40% after the factory acceptance test (FAT), 30% after our site acceptance test (SAT)";
const payText = (q) => q.payment.map((p) => `${p.pct}% ${p.when}`).join(", ");

function startCounter(i) {
  const item = sampleItem(state.quote);
  const { scores, plan } = quoteScores(item);
  const s = scores[i];
  const budgetHigh = plan.rows.find((r) => r.id === item.line).ext.high;
  // Target: bring the comparable total inside the budget, but ask for no more than 10% off.
  const over = Math.max(0, s.comparable.high - budgetHigh);
  const price = Math.floor(Math.max(s.orderValue * 0.9, s.orderValue - over) / 500) * 500;
  state.cf = { line: item.line, i, price, lead: s.quote.lead_weeks, pay: finalAfterSite(s.quote) ? payText(s.quote) : PAY_SAT, asks: Object.fromEntries(counterAsks(s).map((a) => [a.key, a.on])) };
  renderDrawer();
  $("#cf")?.scrollIntoView({ block: "start", behavior: "smooth" });
}

function counterText() {
  const item = sampleItem(state.cf.line);
  const s = quoteScores(item).scores[state.cf.i];
  const q = s.quote;
  const row = RES.rows.find((r) => r.id === item.line);
  const asks = counterAsks(s).filter((a) => state.cf.asks[a.key]);
  return [
    `Subject: Re: quote ${q.ref}, ${partName(row).split(":")[0].toLowerCase()}`,
    "",
    `Hello ${q.vendor},`,
    "",
    `Thank you for quote ${q.ref}. We would like to go ahead, and have a few points to settle before we place the purchase order.`,
    "",
    `Price: ${usd(state.cf.price)} for the scope in your quote${s.required ? ", including the add-ons it lists" : ""} (your quote: ${usd(s.orderValue)}).`,
    `Lead time: ${state.cf.lead} weeks from purchase order to delivery.`,
    `Payment: ${state.cf.pay}.`,
    ...(asks.length ? ["", "We also ask you to:", ...asks.map((a) => `- ${a.text}`)] : []),
    "",
    "If you can agree to these, please send a revised quote and we will issue the purchase order.",
    "",
    "Thank you,",
    "[Your name]",
  ].join("\n");
}

function counterHtml(item, s) {
  const q = s.quote;
  const cf = state.cf;
  const pays = [...new Set([payText(q), PAY_SAT])];
  return `<section class="work cf" id="cf">
    <div class="work-head"><h3>Counter-offer to ${esc(q.vendor)}</h3><button type="button" class="link" data-cfclose>Close</button></div>
    <p class="hint">Starts from the quote. The target price brings the comparable total inside the budget, capped at 10% off. Edit anything; the email updates as you type.</p>
    <div class="cf-grid">
      <label>Target price (USD)<input type="number" name="price" min="0" step="500" value="${cf.price}"><small>Quote: ${usd(s.orderValue)}</small></label>
      <label>Lead time (weeks)<input type="number" name="lead" min="1" step="1" value="${cf.lead}"><small>Quote: ${q.lead_weeks} wk</small></label>
      <label class="wide">Payment<select name="pay">${pays.map((p) => `<option${p === cf.pay ? " selected" : ""}>${esc(p)}</option>`).join("")}</select></label>
    </div>
    <fieldset><legend>Also ask</legend>${counterAsks(s).map((a) => `<label class="chk"><input type="checkbox" data-cfask="${esc(a.key)}"${cf.asks[a.key] ? " checked" : ""}>${esc(a.text)}</label>`).join("")}</fieldset>
    <label class="cf-out">Email<textarea id="cf-text" rows="16" readonly>${esc(counterText())}</textarea></label>
    <div class="pk-act"><button type="button" class="btn primary" data-qcopy>Copy email</button><span class="muted">Then accept the revised quote when it comes back.</span></div>
  </section>`;
}

// ---------- purchase order draft ----------
function poHtml(item, s) {
  const q = s.quote;
  const row = RES.rows.find((r) => r.id === item.line);
  const opt = row.line.options[q.option];
  const lines = [...q.items, ...(q.required_options ?? [])];
  const warn = [];
  if (!s.isFirm) warn.push("part of this quote is only a budget figure: get a firm price before sending");
  if (s.unmet.length) warn.push(`${s.unmet.length} requirement${s.unmet.length > 1 ? "s are" : " is"} not met or not answered`);
  return `<section class="work po" id="po">
    <div class="work-head"><h3>Purchase order (draft)</h3><button type="button" class="btn primary" data-print>Print or save as PDF</button></div>
    <p class="hint">Built from quote ${esc(q.ref)}. If a counter-offer was agreed, change the prices to the agreed figures before sending. The BOM keeps its budget range; this order uses the quoted price.</p>
    ${warn.length ? `<p class="hint bad">Check before sending: ${esc(warn.join("; "))}.</p>` : ""}
    <div class="po-doc">
      <div class="po-title"><b>PURCHASE ORDER</b><span>DRAFT</span></div>
      <div class="po-grid">
        <div><small>PO number</small>Assigned on approval</div>
        <div><small>Date</small>[date]</div>
        <div><small>Quote reference</small>${esc(q.ref)}</div>
        <div><small>Buyer</small>[Company name]<br>[Plant address]</div>
        <div><small>Vendor</small>${esc(opt.vendor)}</div>
        <div><small>Ship to</small>[Plant address], cold-room receiving dock</div>
      </div>
      <table class="po-lines">
        <thead><tr><th>#</th><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead>
        <tbody>${lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.desc)}${i === 0 ? `<small>Our ref: ${esc(item.line)}</small>` : ""}</td><td class="num">1</td><td class="num">${usd(x.usd)}</td><td class="num">${usd(x.usd)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><td colspan="4">Total (USD)</td><td class="num">${usd(s.orderValue)}</td></tr></tfoot>
      </table>
      <dl class="po-terms">
        <dt>Delivery</dt><dd>${q.lead_weeks} weeks. ${esc(q.lead_note)}. ${esc(q.freight_terms)}.</dd>
        <dt>Payment</dt><dd>${q.payment.map((p) => `${p.pct}% (${usd((s.orderValue * p.pct) / 100)}) ${esc(p.when)}`).join("; ")}.</dd>
        <dt>Acceptance</dt><dd>Factory acceptance test (FAT) against the RFQ specification before shipment (${esc(q.fat)}). Site acceptance test (SAT) at our plant after installation.</dd>
        <dt>Warranty</dt><dd>${esc(q.warranty)}.</dd>
        <dt>Conditions of this order</dt><dd><p>The vendor confirms in quote ${esc(q.ref)}:</p><ul>${SQ.requirements.map((r) => `<li><b>${esc(r.label)}:</b> ${esc(q.answers[r.key].text)}</li>`).join("")}</ul>${q.conditions?.length ? `<p>Vendor's conditions: ${esc(q.conditions.join(" "))}</p>` : ""}</dd>
        ${(q.excluded ?? []).length ? `<dt>Not in this order</dt><dd>${esc(q.excluded.map((x) => x.desc).join("; "))}. Ordered separately.</dd>` : ""}
      </dl>
      <div class="po-sign"><div>Approved by (buyer)</div><div>Accepted by (vendor)</div></div>
    </div>
    <div class="pk-act"><button type="button" class="link" data-qundo>Undo accept</button></div>
  </section>`;
}

function exportQuotesCsv() {
  const head = ["sample", "line_id", "vendor", "quote_ref", "received_week", "quoted_usd", "addons_usd", "budget_figure_low_usd", "budget_figure_high_usd", "not_included_usd", "replaces_lines_usd", "comparable_low_usd", "comparable_high_usd", "lead_weeks", "shipping_weeks", "golive_low_week", "golive_high_week", "requirements_not_met", "payment", "warranty", "valid_days", "suggested", "decision"];
  const body = SQ.items.flatMap((item) => {
    const { scores, best } = quoteScores(item);
    const rej = new Set(state.rej[item.line] ?? []);
    return scores.map((s, i) => [
      "yes", item.line, s.quote.vendor, s.quote.ref, s.quote.received_week, s.firm, s.required, s.budgetary.low, s.budgetary.high, s.excluded, Math.round(s.credit),
      Math.round(s.comparable.low), Math.round(s.comparable.high), s.quote.lead_weeks, s.quote.transit_weeks ?? 0, s.goLive.low, s.goLive.high,
      s.unmet.map((r) => r.label).join("; "), payText(s.quote), s.quote.warranty, s.quote.valid_days, i === best ? "yes" : "",
      state.acc[item.line] === i ? "accepted" : rej.has(i) ? "rejected" : "",
    ]);
  });
  download([head, ...body], "cheese-line-sample-quotes.csv");
}

// ---------- CSV ----------
function exportCsv() {
  const rows = visibleRows();
  const picks = Object.keys(state.picks).map((id) => `${id}: ${RES.rows.find((x) => x.id === id)?.option.vendor ?? ""}`);
  const choices = [...DECISIONS.map((d) => `${d.label}: ${OVR.scenario_short_labels?.[state.sel[d.s.id]] ?? state.sel[d.s.id]}`), ...picks.map((p) => `Your pick ${p}`)].join("; ");
  const ruleStatus = (r, key) => {
    const x = foodRules(r.option, r.line.food_exposure).find((y) => y.rule.key === key);
    return x ? STATUS[x.status].text : "";
  };
  const head = ["station", "line_id", "part", "vendor", "model", "part_number", "qty", "unit_low_usd", "unit_high_usd", "price_low_usd", "price_high_usd", "lead_low_wk", "lead_high_wk", ...RULES.map((x) => `rule_${x.label}`), "how_to_buy", "buy_url", "price_source_url", "spec_url", "choices"];
  const n = (v) => String(Math.round(v * 100) / 100);
  const body = rows.map((r) => [
    r.station, r.id, partName(r), r.option.vendor, r.option.model, r.option.part_number, r.qty,
    n(r.unit.low), n(r.unit.high), n(r.ext.low), n(r.ext.high), r.lead.low, r.lead.high,
    ...RULES.map((x) => ruleStatus(r, x.key)),
    PATH_LABEL[r.path], r.option.purchase_url, r.option.price_source_url, r.option.spec_url, choices,
  ]);
  download([head, ...body], "cheese-line-bom.csv");
}

load().catch((err) => {
  console.error(err);
  $("#body").innerHTML = `<p class="empty">Could not load the BOM (${esc(err.message)}). Serve this folder over HTTP; see README.md.</p>`;
});
