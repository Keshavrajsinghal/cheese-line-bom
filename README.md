# Procurement dashboard (Part 2)

A static page (HTML, CSS, ES modules, no build step) for placing the cheese plate line buy.
Five tabs. The first three (Bill of materials, Order plan, Fewer vendors) are **parts only**: hardware
and spares. Integration services (engineering, FAT, install, SAT, training, food trials: SV-01..SV-06)
are not components and are usually one turnkey integrator quote in a separate budget, so they sit on
their own **Integration** tab. Spend shares, the over-40% flag, "Sets go-live", vendor counts and
Fewer-vendors moves are all computed on parts. The custom-built physical parts the research gave to "the
integrator" (OF-01 gantry, CR-01 magazine, I1-02 and I2-02 reject pushers, and any frames moved there)
stay in the BOM under the vendor "Custom fabrication (integrator or machine shop)" (an `order_vendors`
rule). **Order plan** turns the BOM into actions. A sticky jump bar ("RFQs to send now",
"Buy from catalog") scrolls to either list. RFQs: one row per vendor (most urgent first), with its
spend, share and when to order ("needed at week 0", "order by week 4"), plus "Sets go-live" or
"NN% of parts" tags; each row has a Send RFQ button ("Sent ✓" once sent), and opens to its lines and [Packet CSV] Vendor page. Catalog: each seller with its lines shown directly
(ID, name ×qty, price, buy link, and a "Mark ordered" toggle, since the page can't see a purchase go through). Send RFQ opens a side
panel: "Items (N of M)", a checklist of the vendor's lines (all ticked from the Order plan; just the
one line, plus a linked robot or software line, from the BOM); To (the buyer fills it in; the BOM
has no vendor emails); subject and body prefilled and editable; the packet CSV to attach; and "Ask
the vendor": the requirements to confirm in writing, each with a checkbox. The email numbers the
ticked items 1, 2, 3 and puts each item's "please confirm in writing" line under it; our line IDs
never appear in it. They are only in the attached CSV's `our_ref` column, so replies can be matched
back; that CSV has no budget figures. Send opens the mail app (mailto) and marks
the ticked lines sent; a vendor row shows "1 of 3 lines sent", then "Sent · reply due week 4-8"
once every line is sent (the Review quotes list uses the same status). From the BOM, each bought
line has one action in its detail strip and in the "In the plan" column of its comparison table:
"Buy ↗" for catalog lines (opens the seller's page and copies the part number), "Request quote"
for RFQ lines (opens the same Send RFQ panel with just that line, plus a linked robot or software
line, ticked; "Add them" adds the vendor's other lines), or "Draft PO" once a quote is accepted.
Competing quotes: one item can be quoted by several vendors. In the comparison table each RFQ option
has a "Request quote" box (the plan's ticked; alternatives unticked, with a muted reason if they fail
a food rule; catalog options say "List price, no quote needed"), and "Request quotes from N vendors"
opens one email per vendor with a stepper ("Email 1 of 3: MGS Machine · Raque · QUPAQ"). In the Order
plan's Send RFQ panel each item lists "Also ask: Raque · QUPAQ", ticked by default when the vendor's
option passes the food rules. A competing vendor's email uses its own option's model, part number and
asks, with no BOM IDs; linked lines (a robot and its software) go with that vendor's option. Sent
status is kept per line and option: the BOM row says "Quotes requested from 2 vendors", the vendor
row "+1 competing quote requested", and Review quotes "DN-01 ...: awaiting 2 quotes".
**Bill of materials** is the full list, grouped by station. On top sits the Part 1 line diagram
(its 14 boxes and 7 inputs): click a box, or "Not on the diagram", to show only the lines
that build it; click it again or "Show all lines" to clear. On a phone the boxes are one row you
swipe sideways. The diagram can be hidden. Each row is just the line ID, a short
part name and what it does. Clicking a row opens its buying
details: vendor and model, quantity, price, lead time, the brief's food rules (food safe, IP67,
works at 36-40 F) and how to buy. "Compare alternatives" opens a side panel with one comparison
table: options as columns (the plan's pick first, marked by a blue edge), rows for price and the
change vs the plan, lead time (with its basis: published, benchmark or judgment) and go-live (rerun
with that option picked), "Price basis" and "Lead-time basis" rows with how each price and lead time was built and its source, the three food rules
(✓ in writing, ○ confirm, ✕ with a short reason; hover for the vendor's evidence), the line's other
requirements on demand, how to buy, whether the vendor is already on the order, and why, with a
"Use this" button per option. "Hide rows that match" drops rows where every option is the same. The eight design choices (robots, carts, tray wash,
compressor and so on) open with the BOM line they change; the row is tagged "design choice". **Fewer vendors** (view key `suppliers`) lists only the moves that take a vendor off
the order: lines a vendor already on the order could supply instead (e.g. Yaskawa → KUKA). A summary
line totals them ("36 vendors today → 30 if you take all 6 moves · cost · go-live · how many need
written confirmation"). Quoted vendors come first; small catalog buys are a collapsed group. Each
move shows the parts, cost and go-live effect and one tag at most ("Conditional": the new vendor
hasn't confirmed something that is in writing today; "More dependence": it would pass 40% of
parts spend), and opens a side panel comparing now vs proposed per line, with a checkbox per line (a robot
and its software move together), a live total, and Apply / Undo. The vendor count leaves out group
labels that stand for several companies ("Robot vendors (KUKA and Yaskawa)", "Each machine's vendor"). **Review quotes** shows what happens after the RFQs go out, using invented sample
replies for one item (DN-01, the tray denester, one of the lines that set parts delivery): one
quote per option (MGS, Raque, QUPAQ) side by side, a suggested
pick, a counter-offer email, and an Accept button that drafts the purchase order (PO). The other
RFQ vendors, and the integrator RFQ, are listed as awaiting quotes. **Integration** lists the six
services lines (ID, name, purpose, price range); "Choose an integrator" sends one RFQ for all of them
to 2 or 3 integrators through the same Send RFQ panel and stepper as competing quotes ("Email 1 of 3:
Integrator 1 · Integrator 2 · Integrator 3"), each with its own To, subject and body. The BOM names no
integrators, so the To is blank and the greeting is a placeholder. The email asks for a turnkey total
and per-item prices against the page's schedule, and attaches the services packet CSV and a parts list
(vendor, model, quantity; no budget figures). A phase timeline (greys only) shows parts arriving, then
assembly and debug, FAT, ship and install, and SAT on one week axis, fast case above slow case.
Engineering runs alongside the parts arriving and is not counted in the dates (09-lead-time-basis).
The left rail leads with **Parts** (hardware + spares, $0-3M scale) and **Parts delivered** (last part
arrives, week 0-30 scale), each with a band, a dashed ghost of the plan after a change, and the change
vs plan; under them one muted line, "With integration: $A-B · live week C-D". Below 1100px the rail is
a one-line strip with the same figures. Export CSV saves what the open tab shows (Integration: its
services, the phase weeks and the integrators asked). "How this was made" in the top bar opens a side
panel (`#notes=1` opens it directly) with where AI was used and why, the assumptions behind the numbers
(`data.json` meta.assumptions plus the default design choices), and what the plant supplies
(`overrides.json` not_in_bom).

## Serve it

The page loads `data.json` with `fetch`, so it must be served over HTTP (opening the file
directly with `file://` won't load the data).

```bash
python3 -m http.server 8731 --bind 127.0.0.1
```

Run it from this folder, then open http://127.0.0.1:8731/. The open tab, changed choices, your own picks and quote decisions
are kept in the URL (`#view=quotes&sc=SC-03-B&quote=DN-01&acc=DN-01:0&rej=DN-01:2&sent=DN-01:0,GR-06:0`),
so a link reopens the same state. `alt=GR-01` opens a line's alternatives panel; `quote` opens the comparison panel; `acc` and `rej` are the
accepted and rejected quote numbers (0 = first quote). `sent` lists RFQs sent as line : option
(the option says which vendor was asked); an old key without an option (`sent=DN-01`) means the plan's own option. `only` narrows the BOM to one diagram box
(`only=grapes`), the lines not on the diagram (`only=off`) or one line (`only=GR-08`; services lines
are not accepted, they are on the Integration tab). `in=2` asks two integrators instead of three;
`isent=0.1` lists the integrators already emailed (0 = Integrator 1).

## Files

| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The page and its UI. |
| `progress.js` | Purchasing progress: each bought line's stage (RFQ lines: not sent, RFQ sent, quote back, ordered; catalog lines: not ordered, ordered), the BOM section roll-up and the Order plan step-card counts. No DOM. |
| `wording.js` | Reader-facing wording: rewrites the research text's working shorthand (document section numbers, "Part 1", "KB", decision-log IDs, research-team names, assumption markers) as the page loads it. `data.json` itself is not changed. No DOM. |
| `suppliers.js` | Groups the bought parts by vendor: share of parts spend, slack before go-live moves, no-backup lines, and suggested moves (all lines or a chosen subset) scored by rerunning `compute()`. No DOM. |
| `coverage.js` | Places every BOM row on a diagram box (by its `diagram_box`) or in the off-diagram list, for the BOM's diagram map and box filter. No DOM. |
| `coverage.json` | Page-side map of the diagram: the boxes and inputs in diagram order, which `diagram_box` text each box takes, the box fixes (GR-08 moved to Grapes; the SCARA controller X-SC08-01, which has no box, placed on Crackers), short part names, and the off-diagram groups. |
| `quotes.js` | Scores the sample quotes: comparable total, go-live with each quote's lead time, unmet requirements, and the suggested quote. No DOM. |
| `sample-quotes.json` | Invented quote replies for DN-01 (MGS, Raque, QUPAQ), one per BOM option, with leads near the revised 6-10 wk and prices near each budget; QUPAQ answers IP67 and the cold rating as not met. Not real offers; the page labels them as samples. Kept apart from `data.json`. |
| `order.js` | Order plan: groups bought parts into RFQ packets and catalog orders, and works out each line's latest order week from the schedule; `servicesGroup` and `integrationDraft` build the integrator RFQ. No DOM. |
| `model.js` | All arithmetic: quantities and prices per scenario, totals (`totals.parts` = hardware + spares, `totals.total` adds services), schedule (`partsDelivered` = last part arrives, `goLive` = that + assembly, FAT, ship/install, SAT), plates/hr, confidence tiers. No DOM, so Node can run it. |
| `data.json` | Generated from the Part 2 research files (the final BOM and the lead-time basis), which are not in this repo. Figures are copied, not changed. |
| `overrides.json` | Page-side settings: clean vendor names for the order plan (`order_vendors`), data corrections, the pick rule and re-picks (`pick_overrides`, e.g. KUKA deltas), short reasons for exceptions (`pick_notes`), undecided picks (`pick_open`), the keyword patterns that map each requirement to a food rule, the food-trial rule for the schedule, choice labels. |
| `test-order.mjs` | Checks `order.js` under every choice: each bought part appears once, the groups add up to the parts total, no services line is in the plan, every line has an order-by week, the fast-case setters are ordered at the end of the quote round and lead the list, custom-built parts go to custom fabrication; the integrator RFQ (all six services lines, placeholder greeting, schedule, no line IDs); per-line sent status (none / some / all), linked lines ticked together, and an RFQ built from a subset of a vendor's lines. |
| `test-progress.mjs` | Checks `progress.js`: each stage, a competing vendor's RFQ not counting as sent, section counts only for bought lines and only once the buyer has acted, and the step-card counts (a vendor counts once all its lines are sent). |
| `test-wording.mjs` | Checks that none of the text the page shows carries internal shorthand, and that the rewrites keep the grammar. |
| `test-suppliers.mjs` | Checks `suppliers.js` (parts only): shares of parts spend add to 100%, no vendor over 40%, no services line under a vendor or in a move, each vendor's slack matches a rerun of the schedule (late by the slack: no change; one week more: go-live moves a week), moves use only passing, pickable options, partial moves keep the old vendor, linked lines move together, and the Conditional / More dependence flags. |
| `test-competing.mjs` | Checks competing quotes in `order.js`: sent keys per line and option (and old keys), the Order plan count ignoring other vendors, an alternative vendor's email from its own option (model, asks, no BOM IDs, linked lines), and the "Also ask" defaults (food-rule passes ticked, fails unticked, catalog and same-vendor options left out). |
| `test-quotes.mjs` | Checks `quotes.js` on the sample: every quote answers every requirement, payments add to 100%, comparable totals, the LC-03 credit, go-live order, and the suggested quote. |
| `test-model.mjs` | Checks `model.js` against the figures written in the BOM JSON (totals, each station, each line, every scenario's cost and plates/hr, go-live, longest chains, slack, tier counts), with the re-picks switched off; then checks that the re-picks change vendors but not cost or go-live; parts total and parts delivered versus go-live; and the tie-break for the last delivery. |

## Run the tests

From this folder, with Node 20 or later:

```bash
node test-model.mjs
```

```bash
node test-order.mjs
```

```bash
node test-suppliers.mjs
```

```bash
node test-quotes.mjs
```

```bash
node test-competing.mjs
```

```bash
node test-progress.mjs
```

```bash
node test-wording.mjs
```

The page needs nothing else: every number is recomputed in the browser from `data.json`.

## How the numbers are computed

- Your picks: open a line and click "Use this option" on an alternative. The line is then priced at
  that option's listed price and lead time, and totals, go-live, the order plan and the CSV follow.
  Options that belong to a design choice (the SCARA) come only with that choice. Picking a robot
  from another vendor also switches its software line when the BOM has that vendor
  (`pick_links` in `overrides.json`); if not, the row says so.
- Quantity per line = the BOM default plus the `qty_deltas` of each selected scenario option.
- Unit price = `price_used_usd` (includes the 316L premium), or the matching quantity break
  plus one-time tooling (RE-01 to RE-03), or the scenario's replacement option (SC-08-B SCARA).
  SP-06 spares are 2-5% of the listed machines' live extended price.
- Hardware and spares (parts) move with the toggles. Services stay at the rate build-up; the scenario's
  services effect (ratio method) is not added, as in the JSON.
- Schedule: catalog items ordered at week 0, RFQ items after the 1-2 week quote round; food trials
  run alongside (09), so no order waits for them. Parts delivered = latest hardware arrival. Go-live =
  parts delivered + assembly + FAT + ship/install + SAT (or engineering end, if later; 09 does not
  count engineering). When several lines tie for the latest arrival, the one 09 names
  (`critical_path.sets_go_live`) sets it if it is among them; otherwise the rail says "set by N
  lines arriving week X" rather than picking one.
- Plates/hr: the Part 1 model (`step = slowest station + 1.5 s belt move`, uptimes multiplied,
  97% good), with each scenario's station overrides.
- Order by (Order plan tab): the latest week to place the order without moving go-live, the
  earlier of the fast and slow schedules (order week + spare time before the last delivery).
  Spares must arrive by the start of FAT. Services are not on the Order plan: the integrator RFQ
  (Integration tab) is needed at week 0.
  The RFQ email asks the vendor to confirm the line's open requirements in writing; the research's
  open questions are not used anywhere on the page.
- Confidence badge, from the selected option: high confidence = "List price", medium = "Partly
  listed", low with a cited price page = "Estimated from a source", low with none = "Judgment".
- Supplier slack (Order plan rows): for each part on the schedule, its spare weeks before the last
  delivery plus any wait for engineering to finish; a vendor's figure is its tightest line. Spares,
  consumables and services are not on the parts schedule. A "could also supply" move is offered when a
  vendor already on the order has an option for the line that passes the food rules and can be
  picked; it is scored by rerunning the plan with those picks. Mixed vendor names ("KUKA and
  Yaskawa", "each machine's vendor") and LW-11 (kept with the Siemens controls decision) are left
  out. Bundle discounts are not assumed.
- Quote comparison (Review quotes tab, sample data only). Comparable total = quoted price + paid
  add-ons the quote says are needed to meet a requirement + any budget-figure parts (as a range) +
  costs the quote leaves out (our estimate, in `sample-quotes.json`) − the budget midpoint of BOM
  lines the quote makes unnecessary (none in the DN-01 sample). Go-live reruns the
  schedule with the quote's lead time plus shipping, against the plan without any pick on that line.
  Suggested = the lowest comparable total among quotes that are firm and meet every requirement,
  then the earliest go-live. The counter-offer's starting target price brings the comparable total
  inside the budget, but asks for no more than 10% off. Accepting a quote picks that vendor's BOM
  option, so totals, go-live and the order plan follow; the BOM keeps the budget range, and the PO
  uses the quoted price. "Print or save as PDF" prints only the PO.
