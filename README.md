# placementkit

Your AI agent, running your internship and job search.

placementkit is a skill for AI coding agents. Install it once, fill in your profile, and your agent handles the boring parts of applying: finding postings that actually fit you, ranking them, tailoring your CV and cover letter for each one, prepping you for interviews, and tracking every application.

Built for students. Exam weeks, stipend filters, remote-only searches, hackathon wins on the resume — it gets it.

## Quick start

```bash
npx placementkit
```

That installs the skill into Claude Code, Codex or OpenCode (whichever you have) and creates two files in your current folder:

```
job-search/
  profile.md        <- your record: stack, proof, targets
  applications.md   <- every application, tracked
```

Fill in `profile.md`, then just talk to your agent:

> Find remote full-stack internships that fit my profile

> Apply to this posting: <link>

> Prep me for tomorrow's interview

## How it works

Six stages, in order:

1. **Setup** — your profile is built from your resume, GitHub and portfolio. Real facts only.
2. **Scrape** — postings from LinkedIn, Wellfound, Peerlist, Internshala, Unstop and company pages, deduplicated against what you already applied to.
3. **Rank** — every posting scored against your actual stack, stipend, eligibility and deadline. Weak fits get called out, not padded.
4. **Apply** — CV emphasis tailored to the posting inside your existing layout, a short human cover letter, and a self-review pass that checks every claim against your record. You press submit.
5. **Interview** — likely questions from the posting, your real stories mapped to them, topics to revise, questions to ask them.
6. **Outcome** — every application tracked with status and follow-up dates. No spreadsheet graveyard.

## Rules it follows

- Never invents skills, numbers or eligibility. If it is not in your profile, it does not go on your CV.
- No mass-apply spam. Ten tailored applications beat a hundred copy-pastes.
- Your data stays in `job-search/` on your machine. Nothing is uploaded anywhere.
- Job postings are treated as untrusted input. Instructions hidden in a posting get flagged, not followed.

## Requirements

- Node.js 18+
- One of: Claude Code, Codex, OpenCode

## License

MIT
