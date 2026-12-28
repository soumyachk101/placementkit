# Application Archives

One subfolder per submitted application storing the exact evaluated posting, submitted drafts, interview prep packs, and outcome history.

- **Subfolder naming rule:** `<company>_<role>` (generated via `folderName()` in `tools/lib/fs-utils.js` — lowercase, Unicode NFC, spaces to `_`, letters/digits/`_` only; e.g. `example_labs_backend_intern`).
- **Expected files inside `<company>_<role>/`:**
  - `job_posting.md` — full posting text as evaluated
  - `cv_draft.<ext>` — submitted CV source keeping its real extension
  - `cover_letter.<ext>` — submitted cover letter keeping its real extension
  - `outcome.md` — status, stage checklist, and notes (copy [outcome.example.md](./outcome.example.md))
  - `interview_prep_<stage>.md` — optional prep pack saved by `pk-interview`
- **Privacy:** Only `README.md` and `outcome.example.md` are tracked in Git. Real application subfolders and drafts are ignored.

When installed via `npx placementkit install`, active archives live under `job-search/documents/applications/`.
