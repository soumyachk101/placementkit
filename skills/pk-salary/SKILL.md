---
name: pk-salary
description: Look up, validate, and import bring-your-own compensation and salary benchmark datasets from CSV, TSV, or .xlsx files into job-search/salary-data.json. Use when checking pay ranges before applying or negotiating, or converting spreadsheet salary surveys.
---

# Benchmark pay with local data

Turn optional private salary datasets into grounded pay context without external APIs or guessed figures. If bundled with full `placementkit`, also follow `skill/references/salary-benchmarking.md`; otherwise run the standalone flow below.

## Hard rules

- Never invent salary figures or claim a market rate without a cited source.
- Keep `job-search/salary-data.json` private and gitignored. Never paste private survey rows into public repos or external trackers.
- Preserve privacy footnotes (such as suppressed `N/A*` rows) and distinguish index baselines from absolute currency amounts.

## Workflow

1. Check whether `job-search/salary-data.json` exists and passes validation:
   `node tools/salary-lookup.js --validate --root <workspace>`
2. To import a CSV, TSV, or `.xlsx` survey file into JSON atomically:
   `node tools/salary-import.js <input.csv|tsv|xlsx> --output job-search/salary-data.json --source "<label>" --baseline <num>`
   Verify `--list-all` output and re-run `--validate` after import.
3. Look up a target employer (fuzzy matching strips legal suffixes like Inc, LLC, Ltd, GmbH, A/S, and folds Nordic/diacritic characters):
   `node tools/salary-lookup.js "<Company>" --city "<City>" --json --root <workspace>`
4. When no local record exists, state clearly that no local benchmark matched instead of fabricating numbers.

## Handoff

Return the matched company/city row, category counts and index or pay values, baseline definition, source label, and any privacy or validation warnings.

## Example

Use pk-salary. Import my survey.xlsx salary file into job-search/salary-data.json, validate the schema, and look up compensation benchmarks for Acme GmbH in Berlin.
