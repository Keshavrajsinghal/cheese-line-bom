// Savings tab: how the parts price came down, in two stages. First each BOM line was reviewed and the assumption
// behind its price challenged (data.savings.lines, from 13-bom-item-review.json); then the line itself was
// redesigned (data.savings.redesign, from 15-line-redesign.json). Built by build_data.py. No DOM.
import { scrubText } from "./wording.js";

/** The main assumption type behind a line's saving (data.savings.lines[].challenge), in chip order. */
export const CHALLENGES = [
  { key: "quantity", label: "Fewer units" },
  { key: "need", label: "Not needed" },
  { key: "design_hours", label: "Less design" },
  { key: "route", label: "Cheaper route" },
  { key: "spec", label: "Spec relaxed" },
  { key: "price", label: "Real price" },
];
const TAG_LABEL = { ...Object.fromEntries(CHALLENGES.map((c) => [c.key, c.label])), kept: "Kept", other: "Other" };
export const tagLabel = (k) => TAG_LABEL[k] ?? k;

/** A line saves money when either end of its saving is above 0. */
export const changed = (l) => l.saving.low > 0 || l.saving.high > 0;
/** Saving as smaller-larger: a few lines save more at the low end than at the high end. */
export const spread = (s) => ({ low: Math.min(s.low, s.high), high: Math.max(s.low, s.high) });

/** Rows for a filter: "" = every changed line, "kept" = lines that save nothing, else one challenge. */
export function savingRows(sv, filter = "") {
  if (filter === "kept") return sv.lines.filter((l) => !changed(l));
  return sv.lines
    .filter((l) => changed(l) && (!filter || l.challenge === filter))
    .sort((a, b) => spread(b.saving).high - spread(a.saving).high || spread(b.saving).low - spread(a.saving).low);
}

/** The line redesign's structural changes (data.savings.redesign.changes), largest saving first, like the line rows. */
export const redesignRows = (sv) =>
  [...(sv.redesign?.changes ?? [])].sort((a, b) => spread(b.saving_usd).high - spread(a.saving_usd).high || spread(b.saving_usd).low - spread(a.saving_usd).low);

/** Changed lines per challenge, plus the kept count. */
export function challengeCounts(sv) {
  const out = { "": 0, kept: 0 };
  for (const c of CHALLENGES) out[c.key] = 0;
  for (const l of sv.lines) {
    if (!changed(l)) out.kept++;
    else {
      out[""]++;
      out[l.challenge]++;
    }
  }
  return out;
}

// The review log refers to its own working files and cards; the page says what they are.
const DOC = { "05": "the process design", "06": "the food-class rules", "08": "the original BOM", "09": "the lead-time review", 10: "the price review", 12: "the cheaper-equipment review" };
const SV = { "01": "the food trials", "02": "the integrator's engineering", "03": "the factory test (FAT)", "04": "installation", "05": "the site test (SAT)", "06": "training" };
const RULES = [
  [/\b10-price-review\b/g, "the price review"],
  [/\s*\((?:see )?1[02]'s [PX]\d+\)/g, ""],
  [/\b12's [PX]\d+\b/g, "the cheaper-equipment review"],
  [/(?<![-\w])(0[5689]|1[02])'s\b/g, (_, n) => `${DOC[n]}'s`],
  [/\b(?:the )?SV-0([1-6])\b/g, (_, n) => SV[`0${n}`]],
  [/\bOC-([A-Z0-9]{2})(\d\d) ([A-F])\b/g, "$1-$2 option $3"],
  [/\bOC-([A-Z0-9]{2})(\d\d)\b/g, "the $1-$2 review"],
  [/\bSC-\d\d-[A-Z]\b/g, "a design choice"],
  [/\bMI-02\b/g, "the controller decision"],
  [/(^|[.;]\s+)10: /g, "$1The price review: "],
  [/\s*\(0[5-9](?: Section [\d.]+)?\)/g, ""],
  [/\s*\(05 §[\d.]+; [^)]*\)/g, ""],
  [/\(12: /g, "(the cheaper-equipment review: "],
  [/\bSC-0\d note\b/g, "design-choice note"],
  [/\bthe three 08 picks\b/g, "the three picks in the original BOM"],
  [/(?<![-\w.:/$])(0[5689])\b(?=[ ;)])/g, (_, n) => DOC[n]],
];
/** Reader-facing text: the page's usual clean-up, then the review's own shorthand. */
export function reviewText(t) {
  let s = scrubText(t ?? "");
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s.replace(/\bthe the\b/g, "the").replace(/(^|[.!?]\s+)the /g, (m, p) => `${p}The `);
}
