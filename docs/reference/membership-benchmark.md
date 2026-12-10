# Offline held-out gate agreement

Use this evaluator to ask **which events agree**, not whether totals match. The
existing `packages/ui/scripts/replay-review.mjs` replays reviewed count questions;
`packages/host/bench/gate-counts.mjs` measures execution. Neither produces
independent event labels. Do not convert their totals into memberships.

## Freeze the design before seeing test results

1. A private data steward inventories all acquisitions used for training,
   calibration, selection, review, and final testing. Use `development` for
   anything seen during development. Assign whole donors, specimens and related
   acquisition families (aliquots, replicate runs, derived exports, overlapping
   subsets) to one side. Use consistent pseudonyms across the entire inventory.
   Assign a shared family to the full connected set of related acquisitions,
   not merely to each direct pair. If donor identity or lineage is unknown,
   resolve it or exclude that material; don't create a fresh ID per file.
2. Freeze the inventory, versioned predictor, population dictionary, event
   universe, eligibility/exclusions and comparison plan. Record their digests
   privately. Use a single original acquisition on each row of the inventory:
   `source` is the SHA-256 of its exact FCS bytes, `events` its original event
   count. These are declarations, not independently verified by the scorer.
3. Have the reference annotator and predictor produce separate exports without
   seeing each other's masks. Map each decision to its **original zero-based raw
   event ordinal**, not the ordinal after filtering or sorting. Use full gate-path
   definitions; a child is positive only when it and its ancestors admit the
   event. Columns may overlap. A zero is an explicit negative decision, not an
   unknown or unavailable annotation. V1 requires complete annotation on the
   full original universe; do not silently drop samples, events or populations.

Example manifest shape (fictional values; private in real use):

```json
{
  "schema": "flowatlas-membership-v1",
  "populations": ["P0", "P1"],
  "acquisitions": [
    {"source":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","donor":"D1","specimen":"S1","family":"R1","split":"development","events":10},
    {"source":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","donor":"D2","specimen":"S2","family":"R2","split":"test","events":2}
  ]
}
```

For each test source, both export directories must contain `<source>.tsv`.
The header and event IDs must match the manifest exactly. Below, the separators
are literal tabs; the final field has one binary digit per population.

```text
flowatlas-membership-v1	bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb	P0	P1
0	11
1	01
```

From the repository root, with Node 24, on the approved offline machine:

```sh
umask 077
node packages/host/bench/membership.mjs "$MANIFEST" "$REFERENCE_DIR" "$PREDICTION_DIR" > "$NEW_PRIVATE_REPORT"
```

Use a new output path outside source control; only a zero exit code yields a
complete result. No raw FCS, network, GPU, studio or dataset download is used.
The reader streams rows, checks the full expected event range, and only opens
test files. It rejects declared cross-split relationships. It cannot detect an
omitted training acquisition, false identity, mislabelled ordinal, copied mask,
or leaked holdout. Verify provenance and permissions independently.

## Read the report and establish a human baseline

The report indexes populations by manifest order without copying private keys.
For each population it includes pooled TP/FP/FN/TN, reference and predicted
positive counts, prevalence, precision, recall and F1. Inspect supports and
errors for rare populations rather than treating high true-negative counts as
good agreement. Undefined ratios are `null`: both empty gives no F1; one empty
and the other nonempty gives F1 zero. The donor-macro F1 pools that donor's
acquisitions first, then weights each scorable donor equally. Compare
`scorableDonors` to `donors` before interpreting it. Related runs may still
overweight events within a donor; predeclare which runs to include.

For expert–expert agreement, obtain **two independently produced, blinded expert
exports** on the same frozen test acquisitions and dictionary. Run A as reference
and B as prediction. Run the frozen candidate against A and against B separately.
Compare the per-population supports, errors and donor-macro scores side by side;
precision and recall are directional. Retain disagreement and any adjudication
as separate records. Don't tune on these results, treat either expert as absolute
truth, or claim equivalence from a point estimate. For later uncertainty analysis
resample independent donor groups, not individual events. No such expert baseline
or real-world performance result is supplied here.
