# Procurement dashboard (Part 2)

A static page (HTML, CSS, ES modules, no build step) for placing the cheese plate line buy.
Four tabs, all **parts only**: hardware and spares. Integration services (engineering, FAT, install, SAT,
training, food trials: SV-01..SV-06) are not components and are usually one turnkey integrator quote in a
separate budget, so the page leaves them out: they stay in `08-bom-final.json` but are not shown in the BOM,
the Order plan, the quotes or any total. Spend shares, the over-40% flag, "Sets go-live" and vendor counts
are all computed on parts. The custom-built physical parts the research gave to "the
integrator" (OF-01 gantry, CR-01 magazine, I1-02 and I2-02 reject pushers, and any frames moved there)
stay in the BOM under the vendor "Custom fabrication (integrator or machine shop)" (an `order_vendors`
rule). **Order plan** turns the BOM into actions. A sticky jump bar ("RFQs to send now",
"Buy from catalog") scrolls to either list. RFQs: one row per vendor (most urgent first), with its
spend, share and when to order ("needed at week 0", "order by week 4"), plus "Sets go-live" (only
vendors with no spare weeks in both the fast and slow schedules; the BOM and Review quotes tag lines by the same rule) or "NN% of parts" tags; each row has a Send RFQ button ("Sent ✓" once sent), and opens to its lines and [Packet CSV] Vendor page. Catalog: each seller with its lines shown directly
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
**Savings** (the second tab, right after Bill of materials) opens with a short header saying it only explains the cost-cutting methods. It shows the
two passes that brought the parts price down (the grader found the first estimate high): a top line with three
stages (original BOM, struck through → after the line-by-line review → after the line redesign, each with what it
saved, then the total saved and about what share), then one card per pass. Every stage counts the lines added on
this page after the review (RE-04), so the top line starts at about $1.03-2.08M and ends at the rail's Parts figure. **1. Line-by-line review**: how many
lines changed or were kept, and how much of the saving rests on a trial or an answer, then one row per
line (ID, name, the main assumption type as a grey tag, the saving), sorted by saving, first 8 then "Show all".
Chips filter by the assumption type (Fewer units, Not needed, Less design, Cheaper route, Spec relaxed, Real
price) or show the Kept lines, each with a one-line reason. A row opens the side panel: the assumptions
challenged (each tagged), what we found, before and after (a price the review gave only in words, e.g. "~$5.0-10.6k" or "Price from the RFQ", is shown as written), risk, what the saving depends on, the lines it also
changed (each opens its own panel) and the options considered. **2. Line redesign**: one row per structural change
(R1-R8: ID, title, assumption type, saving), sorted by saving; a row opens a panel with the assumption challenged,
what changed, every BOM line it touched (quantity and cost before → after, totals and saving), plates per hour,
risk and what it depends on. Hash: `#view=savings&chal=quantity&line=CH-07` (or `line=R1`).
The data is `data.savings`, built from `../../13-bom-item-review.json` (lines) and `../../15-line-redesign.json`
(`redesign`: `structural_changes`, starting at 13's after-figure); the shorthand in both (SV-02, OC-CR02, SC-07-A,
"12's P07") is rewritten for the reader by `savings.js`, which also takes out working references ("(15, R8)", "(10)", "08's", class keys such as `cold_room`).
**Bill of materials** is the full list, grouped by station. On top sits the line diagram, with a switch between
two maps so the original design can be set against the new one. **Redesigned line** (the default) is the line as it is
now, after the line-by-line review (13) and the redesign (15-line-redesign, Package B): 11 boxes. Grapes and
cheese are one delta box; the before-lid camera and pusher are gone, so the height gate sits with the lidder and
the after-lid camera is the only inspection; the two rework tables are one; the gantry's Outfeed is now "Hand
unload (Operator 2)". Changed boxes carry a "changed" tag, and hovering says what they replaced and which pass
changed them. It leaves out lines that aren't bought, unless optional or bought again by a choice (SC-07-A).
**Original design** is the Part 1 diagram; each box still lists
the lines removed since, by either pass, and says how many ("5 removed"), and it leaves out OF-06, which the
redesign added. Hash: `map=orig`. Click a box, or "Not on the diagram", to show only the lines that build it;
click it again or "Show all lines" to clear. A removed line shows "removed in redesign" or "removed in review"
instead of "not bought", and every line the redesign touched says what changed and what it was before in its
detail strip. On a phone the boxes are one row you
swipe sideways. Each station's count is the lines bought there; lines not bought (removed by either pass) sit in one
collapsed "Removed (n)" row at the bottom of their station (opened by a click, a search, a box filter or an opened
line), and a station with nothing bought shows only that row. Optional lines and design-choice lines (the I2-05
metal detector) stay in place. The diagram can be hidden. Each row is just the line ID, a short
part name and what it does. Clicking a row opens its buying
details: vendor and model, quantity, price, lead time, the brief's food rules (food safe, IP67,
works at 36-40 F) and how to buy. "Compare alternatives" opens a side panel with one comparison
table: options as columns (the plan's pick first, marked by a blue edge), rows for price and the
change vs the plan, lead time (with its basis: published, benchmark or judgment) and go-live (rerun
with that option picked), "Price basis" and "Lead-time basis" rows with how each price and lead time was built and its source, the three food rules
(✓ in writing, ○ confirm, ✕ with a short reason; hover for the vendor's evidence), the line's other
requirements on demand, how to buy, whether the vendor is already on the order, and why, with a
"Use this" button per option. "Hide rows that match" drops rows where every option is the same. The eight design choices (robots, carts, tray wash,
compressor and so on) open with the BOM line they change; the row is tagged "design choice". **Review quotes** shows what happens after the RFQs go out, using invented sample
replies for one item (DN-01, the tray denester, one of the lines that set parts delivery): one
quote per new-machine option (MGS, Raque, QUPAQ) side by side, with a line saying the plan's budget is for a
used, rebuilt denester; a suggested pick, a counter-offer email, and an Accept button that drafts the
purchase order (PO) from that vendor's option. The other RFQ vendors are listed as awaiting quotes.
The left rail leads with **Parts** (hardware + spares, $0-3M scale) and **Parts delivered** (last part
arrives, week 0-30 scale), each with a band, a dashed ghost of the plan after a change, and the change
vs plan; under them one muted line, "Go-live week C-D" (parts delivered, then assembly, FAT, ship and
install, and SAT, from the schedule). No figure adds integration services to the parts. Below 1100px the
rail is a one-line strip with the same figures. Export CSV saves what the open tab shows. "Resources Used" in the top bar opens a side
panel (`#notes=1` opens it directly) listing where AI was used and why.

The earlier all-in-one dashboard is kept in `archive/v1-full/` for reference (it won't run from
there; it expects to sit next to `model.js`).

## Serve it

The page loads `data.json` with `fetch`, so it must be served over HTTP (opening the file
directly with `file://` won't load the data).

```bash
python3 -m http.server 8731 --bind 127.0.0.1
```

Then open http://127.0.0.1:8731/. The open tab, changed choices, your own picks and quote decisions
are kept in the URL (`#view=quotes&sc=SC-03-B&quote=DN-01&acc=DN-01:0&rej=DN-01:2&sent=DN-01:0,GR-06:0`),
so a link reopens the same state (an old `view=integration` link opens the BOM). `alt=GR-01` opens a line's alternatives panel; `quote` opens the comparison panel; `acc` and `rej` are the
accepted and rejected quote numbers (0 = first quote). `sent` lists RFQs sent as line : option
(the option says which vendor was asked); an old key without an option (`sent=DN-01`) means the plan's own option. `only` narrows the BOM to one diagram box
(`only=grapes`), the lines not on the diagram (`only=off`) or one line (`only=GR-08`; services lines
are not accepted: they are not on the page).

## Files

| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The page and its UI. |
| `progress.js` | Purchasing progress: each bought line's stage (RFQ lines: not sent, RFQ sent, quote back, ordered; catalog lines: not ordered, ordered), the BOM section roll-up and the Order plan step-card counts. No DOM. |
| `wording.js` | Reader-facing wording: rewrites the research text's working shorthand (document section numbers, "Part 1", "KB", decision-log IDs, research-team names, assumption markers) as the page loads it. `data.json` itself is not changed. No DOM. |
| `suppliers.js` | Groups the bought parts by vendor: share of parts spend, the over-40% flag, slack before go-live moves, whether it (or one line) sets go-live, and no-backup lines. Used by the Order plan and the BOM's alternatives table. No DOM. |
| `coverage.js` | Places every BOM row on a diagram box (by its `diagram_box`) or in the off-diagram list, for the BOM's diagram map and box filter; picks the map (`layoutCfg`) and the rows each map shows (`layoutRows`: the new map drops lines the redesign removed, the original drops lines it added). No DOM. |
| `coverage.json` | Page-side map of the diagram: the boxes and inputs in diagram order (the original design; `redesign` holds the redesigned line's boxes, inputs and columns, with `was` on each changed box), which `diagram_box` text each box takes, the box fixes (GR-08 moved to Grapes; the SCARA controller X-SC08-01, which has no box, placed on Crackers), short part names, and the off-diagram groups. |
| `savings.js` | Savings tab: the assumption types, filters and sort (line rows and redesign rows), smaller-larger ranges, and the rewrite of the review log's shorthand. No DOM. |
| `quotes.js` | Scores the sample quotes: comparable total, go-live with each quote's lead time, unmet requirements, and the suggested quote. No DOM. |
| `sample-quotes.json` | Invented quote replies for DN-01 (MGS, Raque, QUPAQ), each pointing at its own vendor's BOM option (`option`; MGS is option 3, the used rebuilder is option 0) with a `budget_note` saying they are new machines against a used-machine budget, with leads near the revised 6-10 wk and prices near each budget; QUPAQ answers IP67 and the cold rating as not met. Not real offers; the page labels them as samples. Kept apart from `data.json`. |
| `order.js` | Order plan: groups bought parts into RFQ packets and catalog orders, and works out each line's latest order week from the schedule. No DOM. |
| `model.js` | All arithmetic: quantities and prices per scenario, totals (`totals.parts` = hardware + spares, the page's figure; `totals.total` adds services and is not shown), schedule (`partsDelivered` = last part arrives, `goLive` = that + assembly, FAT, ship/install, SAT), plates/hr, confidence tiers. No DOM, so Node can run it. |
| `data.json` | Generated from `../../08-bom-final.json`, `06-bom-classes.json`, the AI-usage notes in `07-sourcing-all.json` the line review in `13-bom-item-review.json` (`savings`: one row per line ID, each line's `challenge`) and the line redesign in `15-line-redesign.json` (`savings.redesign`: its structural changes; the build fails if 15 doesn't start at 13's after-figure or its changes don't add up). Figures are copied, not changed. |
| `overrides.json` | Page-side settings: clean vendor names for the order plan (`order_vendors`), data corrections, the pick rule and re-picks (`pick_overrides`, e.g. KUKA deltas), short reasons for exceptions (`pick_notes`), undecided picks (`pick_open`), the keyword patterns that map each requirement to a food rule, the food-trial rule for the schedule, choice labels. |
| `build_data.py` | Rebuilds `data.json`. |
| `test-order.mjs` | Checks `order.js` under every choice: each bought part appears once, the groups add up to the parts total, no services line is in the plan, every line has an order-by week, the fast-case setters are ordered at the end of the quote round and lead the list, custom-built parts go to custom fabrication; per-line sent status (none / some / all), linked lines ticked together, and an RFQ built from a subset of a vendor's lines. |
| `test-progress.mjs` | Checks `progress.js`: each stage, a competing vendor's RFQ not counting as sent, section counts only for bought lines and only once the buyer has acted, and the step-card counts (a vendor counts once all its lines are sent). |
| `test-savings.mjs` | Checks `data.savings` and `savings.js`: one row per line ID with merged decisions added, changed lines add up to the review's saving, before less saving is after; the redesign starts where the review ends, its eight changes add up (each change's lines to its before and after, the changes to the total), and its after-figure matches the BOM's parts total (the rail is higher only by page-added lines), and the top line with RE-04 in every stage starts at about $1.03-2.08M and ends at the rail; R1's payload check is against the KUKA and R4 needs the caterer's OK; one main assumption type per changed line, chip counts, sort, smaller-larger ranges, one pick per option list, and no internal references in panel text (document and change references, class keys, who approved what; the check is tested against examples of each). |
| `test-wording.mjs` | Checks that none of the text the page shows carries internal shorthand, and that the rewrites keep the grammar. |
| `test-suppliers.mjs` | Checks `suppliers.js` (parts only): shares of parts spend add to 100%, no vendor over 40%, no services line under a vendor, custom-built parts under custom fabrication, "Sets go-live" only on vendors and lines with no slack in both cases, and each vendor's slack matches a rerun of the schedule (late by the slack: no change; one week more: go-live moves a week). |
| `test-coverage.mjs` | Checks `coverage.js` on both maps under every choice: every row lands on a box or off the diagram, each map hides only what it should, every box has a bought line (on the original map, unless the redesign removed them all), only LW-17, LW-10 and LW-20 sit on more than one box, and the box counts; that every original box and input label still exists on `../../IM.exclidraw`; and that the new map's columns, inputs and changed boxes are complete. |
| `test-competing.mjs` | Checks competing quotes in `order.js`: sent keys per line and option (and old keys), the Order plan count ignoring other vendors, an alternative vendor's email from its own option (model, asks, no BOM IDs, linked lines), and the "Also ask" defaults (food-rule passes ticked, fails unticked, catalog and same-vendor options left out). |
| `test-quotes.mjs` | Checks `quotes.js` on the sample: every quote points at its own vendor's option, every quote answers every requirement, payments add to 100%, comparable totals, the LC-03 credit, go-live order, and the suggested quote. |
| `test-model.mjs` | Checks `model.js` against the figures written in the BOM JSON (totals, each station, each line, every scenario's cost and plates/hr, go-live, longest chains, slack, tier counts), with the re-picks switched off; then checks that the re-picks change vendors but not cost or go-live, that only the plan's pick is priced at `price_used_usd` (picking ABB for GR-01 raises the total), and that the default parts total is $278,449-533,430; parts total and parts delivered versus go-live; and the tie-break for the last delivery. |

## Regenerate after the BOM changes

```bash
python3 build_data.py
```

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
node test-coverage.mjs
```

```bash
node test-competing.mjs
```

```bash
node test-savings.mjs
```

The page needs nothing else: every number is recomputed in the browser from `data.json`.

## How the numbers are computed

- Your picks: open a line and click "Use this option" on an alternative. The line is then priced at
  that option's listed price and lead time, and totals, go-live, the order plan and the CSV follow.
  Options that belong to a design choice (the SCARA) come only with that choice. Picking a robot
  from another vendor also switches its software line when the BOM has that vendor
  (`pick_links` in `overrides.json`); if not, the row says so.
- Quantity per line = the BOM default plus the `qty_deltas` of each selected scenario option.
- Unit price = `price_used_usd` (includes the 316L premium) for the line's plan pick (the BOM's first option, or
  the page-side re-pick such as GR-01's KUKA delta); any other option at its own `unit_price_usd`; or the matching quantity break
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
  Spares must arrive by the start of FAT. Services are not on the Order plan: they are quoted apart.
- Spares kits for the two robots (SP-05) go to "Robot vendors (KUKA and Yaskawa)", with the robot cables
  (LW-13): one line, one quantity, so the RFQ goes to both and each quotes the kit for its own robot.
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
