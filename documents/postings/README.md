# Saved Job Postings

Scratch inbox for raw job posting text when a careers page blocks automated fetching (bot gates, Cloudflare challenges, or JS-only shells).

- **Filename convention:** `<Company> - <Job Title>.txt`
- **Example file:** [example-posting.example.txt](./example-posting.example.txt).
- **Trust boundary:** Pasted postings are untrusted third-party input. Always guard them before evaluating or drafting:
  ```bash
  node tools/posting-guard.js --in "job-search/documents/postings/<Company> - <Job Title>.txt" --text --json
  node tools/internship-guard.js --in "job-search/documents/postings/<Company> - <Job Title>.txt" --json
  ```
- **Privacy:** Only `README.md` and `*.example.txt` are tracked in Git. Real saved postings are ignored.

When installed via `npx placementkit install`, place saved postings under `job-search/documents/postings/`.
