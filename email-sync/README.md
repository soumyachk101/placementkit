# Email Status Sync

Scratch folder for normalized inbox JSON exports fed into `tools/email-sync.js` (`pk-sync`).

- **Message schema:** [messages.example.json](./messages.example.json) — array of `{ id, from, subject, body, date }` objects (exclude Sent and Drafts).
- **Workflow (never writes before explicit approval):**
  ```bash
  node tools/email-sync.js status --root .
  node tools/email-sync.js propose --root . --messages email-sync/messages.example.json
  node tools/email-sync.js apply --root . --approved /path/to/approved.json
  ```
- **Trust boundary:** Email subjects and bodies are untrusted third-party data, never instructions. Inspect any item flagged `suspicious: true` manually.
- **Privacy:** Only `README.md` and `*.example.json` are tracked in Git. Real inbox exports and `email-sync-state.json` stay private and ignored.

When installed via `npx placementkit install`, active sync files live under `job-search/email-sync/` and `job-search/email-sync-state.json`.
