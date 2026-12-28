# Custom Template Manifest: <Template Name>

Copy this file to `TEMPLATE.md` inside your custom template folder:
`job-search/templates/<cv|cover-letters>/<template-name>/TEMPLATE.md`

Store only `[PLACEHOLDER]` tokens in the companion skeleton (`template.<ext>`). Do not commit personal details or proprietary font files.

- **Type:** `cv` | `cover-letter`
- **Source extension:** `.tex` | `.typ` | `<other>`
- **Engine / toolchain:** `<e.g. lualatex, pdflatex, xelatex, typst 0.12+>`
- **Page limit:** `<1 | 2>`
- **Fonts:** `<system font names, or note local fonts/ folder kept private>`
- **Packages:** `<required TeX packages, .cls/.sty files, or Typst packages>`
- **Compile command:** `<exact reproducible command, e.g. lualatex template.tex>`

## Style rules
- Margins and spacing: `<paper size, margins, line spacing>`
- Color palette: `<primary accent, muted text, link color>`
- Date format: `<ASCII hyphen ranges, e.g. 2024-2026>`
- Link handling: `<print visible URLs so ATS text layers retain them>`
- Section order: `<ordered list of expected sections>`

## Known pitfalls
- `<engine or package version quirk>`
- `<ATS text-extraction issue, e.g. icon bullets or decomposed accents>`
- `<overflow, orphan, or page-break behavior>`
- `<character escaping rules for &, %, #, _, $>`

## Verification checklist
- Compiles cleanly from a fresh copy with placeholder content.
- Produces the target page count with no overflow warnings.
- Passes plain-text and layout checks:
  - `node <skill-dir>/tools/verify-pdf.js <output.pdf> --pages <limit> --ascii-dates`
  - `node <skill-dir>/tools/verify-layout.js <output.pdf>`
