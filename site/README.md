# placementkit showcase website

Next.js 15 (App Router) static showcase and documentation website for `placementkit` (`output: 'export'`). Powered by `animejs` v5 for the interactive eight-stage pipeline graph and rubric/anatomy charts, with 19 pre-rendered `/docs` pages, a global `Cmd+K` search palette, and 26 official brand SVG marks from `@lobehub/icons-static-svg` and `simple-icons` (plus 7 clean geometric monograms).

This subproject lives under `site/` with its own `package.json` and is excluded from the root zero-dependency `placementkit` npm tarball.

## Develop locally

```bash
cd site
npm install
npm run dev
```

Open `http://localhost:3000`.

## Build static export

```bash
cd site
npm run build
```

Next.js writes the static site to `site/out/`.

> Note: do not run `npm run build` while `npm run dev` is active in the same terminal session, as both write to `site/.next/`.

## Deploy

- **GitHub Pages:** deploy `site/out/` via GitHub Actions.
- **Vercel / Netlify / Cloudflare Pages:** set Root Directory to `site`, Build Command to `npm run build`, and Output Directory to `out`.
