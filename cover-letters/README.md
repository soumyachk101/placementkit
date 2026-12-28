# Cover Letters

Tailored cover letter sources and compiled PDFs for `pk-apply`.

- **Starter template:** [cover_example.tex](./cover_example.tex) (standard LaTeX packages only; no custom `.cls` or bundled fonts required).
- **Compile & verify:**
  ```bash
  pdflatex cover_example.tex
  node tools/verify-pdf.js cover_example.pdf --pages 1 --ascii-dates
  ```
  `lualatex` and `xelatex` are also supported.
- **Rules:** Target 1 page (~250-300 words across body paragraphs), cite only verified facts from `job-search/profile.md`, avoid lifted 5+ word phrases from the posting, and keep date ranges ASCII (`2025-2026`).
- **Privacy:** Only `README.md` and `cover_example.tex` are tracked in Git. Personal `.tex` drafts and `.pdf` outputs are ignored.

When installed via `npx placementkit install`, active cover letters live under `job-search/cover-letters/`.
