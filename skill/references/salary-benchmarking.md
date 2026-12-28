# Salary Benchmarking (Optional)

Benchmark employer compensation against your own private dataset during fit evaluation or offer comparisons. This workflow is **completely optional**: when `job-search/salary-data.json` does not exist, skip salary benchmarking silently.

Keep `job-search/salary-data.json` private and untracked in git — datasets often contain union surveys, peer reports, or personal research.

## Dataset schema (`job-search/salary-data.json`)

See `<skill-dir>/templates/salary-data.example.json` for a starter file. Structure:

```json
{
  "metadata": {
    "source": "Survey or personal notes (2026)",
    "index_baseline": 100,
    "index_label": "Index",
    "baseline_description": "Index 100 = median entry-level pay"
  },
  "companies": [
    {
      "company": "Example Corp Ltd",
      "city": "Bengaluru",
      "categories": {
        "all_employees": { "count": 40, "index": 108.5 },
        "engineering": { "count": 15, "index": 114.2 }
      }
    }
  ]
}
```

- `metadata.index_baseline`: numeric reference point (for example `100` for indexed surveys, or `0` when storing absolute currency values).
- `metadata.index_label`: column header shown in lookup output (for example `"Index"` or `"Monthly stipend (INR)"`).
- `metadata.baseline_description`: plain-language note explaining how to read numbers.
- `companies[].company`: required company name string.
- `companies[].city`: optional city/region string used with `--city`.
- `companies[].categories`: named buckets, each holding numeric `count` and/or `index` values.

## Lookup, list, and validate commands

```bash
# Fuzzy lookup for one company (strips legal suffixes like Inc/LLC/Ltd/Pvt Ltd/GmbH/A/S, folds accents/Nordic chars)
node <skill-dir>/tools/salary-lookup.js "<Company>" [--city "<City>"] [--json] [--data <path>] [--root <workspace>]

# List all stored companies
node <skill-dir>/tools/salary-lookup.js --list-all [--data <path>] [--root <workspace>]

# Validate schema, finite baselines, category types, and duplicate company warnings
node <skill-dir>/tools/salary-lookup.js --validate [--data <path>] [--root <workspace>]
```

Always run `--validate` after hand-editing or importing a dataset. When a dataset contains suppressed/privacy-redacted rows (`null` values), output notes them with an `N/A*` footnote.

## Importing from CSV or TSV

`salary-import.js` is zero-dependency and imports `.csv` or `.tsv` files directly. **If your source data is an `.xlsx` / Excel workbook, export the sheet to UTF-8 CSV or TSV first** (no spreadsheet package is bundled).

```bash
node <skill-dir>/tools/salary-import.js <input.csv|tsv> \
  [--output job-search/salary-data.json] \
  [--source "Survey Name 2026"] \
  [--baseline 100] \
  [--baseline-desc "Index 100 = median pay"] \
  [--delimiter ","]
```

What the importer handles:
- Auto-detects the header row (prefers corroborated headers, falls back cleanly).
- Recognizes company, city, ID, count, and index/pay columns, including combined `"Company, City"` fields (split on the last comma so names containing commas stay intact).
- Pairs adjacent count/index columns automatically (a bare single pair defaults to `all_employees`).
- Parses localized numbers (`1.234,56` and `1,234.56`) while rejecting ambiguous or non-finite values.
- Writes atomically to `--output` (defaults to `job-search/salary-data.json`).

## Interpreting index vs. absolute pay

- **Index data (e.g., baseline `100`):** compare percentage delta against `metadata.index_baseline` (`112.0` -> `+12.0% vs baseline`). Check `count` before trusting small samples. Do not present index points as currency amounts.
- **Absolute pay data (e.g., baseline `0`, currency label):** quote values directly in the unit stated in `metadata.index_label` (monthly stipend, annual CTC, hourly rate) and note whether figures are gross/base or total comp from `baseline_description`.
- **Missing company or file:** omit the salary section cleanly and never invent estimates.
