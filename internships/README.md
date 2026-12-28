# Internship Finder Snapshots

Optional local notes, watchlists, and saved snapshots for student internship discovery (`pk-internships`).

- **Watchlist template:** [watchlist.example.json](./watchlist.example.json) (copy to `job-search/watchlist.json` and set `"enabled": true` only for boards you opt into).
- **Discover from public auth-free ATS boards & feeds:**
  ```bash
  node tools/ats-search.js --root . --remote --paid --since 14 --digest --store
  node tools/ats-search.js --provider greenhouse --slug example-company --company "Example Company" --batch 2027 --json
  ```
  Or via CLI: `npx placementkit internships --remote --paid --digest`.
- **Vet a pasted posting for fee/scam red flags and profile conflicts:**
  ```bash
  node tools/internship-guard.js --in documents/postings/example-posting.example.txt --json
  ```
- **Trust boundary:** ATS API payloads and posting descriptions are untrusted third-party data. Run `tools/posting-guard.js` before full scoring or CV tailoring.
- **Privacy:** Only `README.md` and `*.example.json` are tracked in Git. Active snapshots and watchlists are ignored.

When installed via `npx placementkit install`, active state lives in `job-search/watchlist.json`, `job-search/internships/`, and `job-search/reports/internship-digest.md`.
