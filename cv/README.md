# CV Drafts

Tailored CV sources and compiled PDFs for `pk-apply`.

- **Starter template:** [main_example.tex](./main_example.tex) (copy to `main_<company>_<role>.tex` and tailor with verified facts from `job-search/profile.md` only).
- **Compile & verify:**
  ```bash
  lualatex main_example.tex
  node tools/verify-pdf.js main_example.pdf --pages 1 --ascii-dates
  node tools/verify-layout.js main_example.pdf
  ```
  `pdflatex` and `xelatex` also work via the `\ifpdftex` guard. Both verification tools degrade cleanly if Poppler is not installed.
- **Rules:** Use ASCII hyphens in date ranges (`2024-2026`, not `--` or en-dash), preserve the layout, and keep every printed URL literal and clickable.
- **Privacy:** Only `README.md` and `main_example.tex` are tracked in Git. Personal `.tex` drafts and `.pdf` outputs are ignored.

When installed via `npx placementkit install`, active CV drafts live under `job-search/cv/`.
