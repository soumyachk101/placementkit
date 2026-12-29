import { notFound } from 'next/navigation';
import { DocsShell } from '@/components/DocsShell';
import { MarkdownRenderer, extractHeadings } from '@/components/MarkdownRenderer';
import {
  AgentsDirectoryDoc,
  McpDirectoryDoc,
  SkillsDirectoryDoc,
} from '@/components/DocsReferenceTables';
import { CopyButton } from '@/components/CopyButton';
import { PLACEMENTKIT_DATA } from '@/lib/data';
import { REFERENCE_DOCS } from '@/lib/docs-data';
import { ALL_DOCS_NAV } from '@/lib/docs-nav';

export function generateStaticParams() {
  return ALL_DOCS_NAV.map((item) => ({ slug: item.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const entry = ALL_DOCS_NAV.find((i) => i.slug === slug);
  if (!entry) return { title: 'Docs | placementkit' };
  return {
    title: `${entry.title} | placementkit Docs`,
    description: entry.description,
  };
}

export default async function DocDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const navEntry = ALL_DOCS_NAV.find((i) => i.slug === slug);
  if (!navEntry) notFound();

  const refDoc = REFERENCE_DOCS.find((d) => d.slug === slug);
  if (refDoc) {
    const headings = extractHeadings(refDoc.markdown);
    return (
      <DocsShell
        title={refDoc.title}
        description={refDoc.description}
        slug={refDoc.slug}
        headings={headings}
      >
        <MarkdownRenderer markdown={refDoc.markdown} />
      </DocsShell>
    );
  }

  if (slug === 'quickstart') {
    return (
      <DocsShell title={navEntry.title} description={navEntry.description} slug={slug}>
        <div className="doc-prose">
          <p>
            Requires Node.js 18+. Optional binaries (Poppler, TeX, Bun) are detected locally by{' '}
            <code>npx placementkit doctor</code>. Read-only commands never create or edit files.
          </p>
          <div className="doc-code-block">
            <div className="doc-code-head">
              <span className="doc-code-lang">sh</span>
              <CopyButton text="npx placementkit" label="Copy" compact />
            </div>
            <pre>
              <code>{`npx placementkit
npx placementkit install --print-mcp-config
npx placementkit add discover --agent claude-code,codex,antigravity --dry-run
npx placementkit doctor`}</code>
            </pre>
          </div>
          <h2>CLI commands</h2>
          <div className="doc-table-wrap">
            <table className="doc-table">
              <thead>
                <tr>
                  <th>Command</th>
                  <th>Purpose</th>
                </tr>
              </thead>
              <tbody>
                <tr><td><code>npx placementkit</code></td><td>Interactive picker on TTY; prints help only in a pipe</td></tr>
                <tr><td><code>npx placementkit list</code></td><td>List 3 field kits, 11 modular skills, and full bundle</td></tr>
                <tr><td><code>npx placementkit agents [words]</code></td><td>List or search all 33 coding-agent targets</td></tr>
                <tr><td><code>npx placementkit find &lt;words&gt;</code></td><td>Search modular skill names and descriptions</td></tr>
                <tr><td><code>npx placementkit show &lt;target&gt;</code></td><td>Print starter chat prompts for a skill, kit, or full bundle</td></tr>
                <tr><td><code>npx placementkit prompt &lt;skill&gt;</code></td><td>Print skill body without YAML frontmatter</td></tr>
                <tr><td><code>npx placementkit add &lt;target&gt; --agent &lt;ids&gt;</code></td><td>Preview (<code>--dry-run</code>) or install skills (<code>--yes</code>)</td></tr>
                <tr><td><code>npx placementkit install [--print-mcp-config]</code></td><td>Install full bundle into detected Claude Code, Codex, and OpenCode dirs</td></tr>
                <tr><td><code>npx placementkit internships [args...]</code></td><td>Run <code>tools/ats-search.js</code> against public ATS boards</td></tr>
                <tr><td><code>npx placementkit portals [args...]</code></td><td>Run <code>tools/portal-manager.js</code></td></tr>
                <tr><td><code>npx placementkit mcp</code></td><td>Start local stdio MCP server (23 tools)</td></tr>
                <tr><td><code>npx placementkit doctor</code></td><td>Check Node.js, Poppler, TeX, Bun, agents, and local workspace</td></tr>
                <tr><td><code>npx placementkit validate [--strict]</code></td><td>Run <code>tools/validate-pkg.js</code></td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </DocsShell>
    );
  }

  if (slug === 'workspace-folders') {
    const folders = [
      ['cv/', 'Tailored CV drafts (starter main.tex) and compiled PDFs'],
      ['cover-letters/', 'Tailored cover letters (starter cover.tex) and PDFs'],
      ['documents/cv/', 'Master resumes (.pdf, .tex)'],
      ['documents/linkedin/', 'LinkedIn PDF export for date and role cross-checks'],
      ['documents/diplomas/', 'Degree certificates and transcripts'],
      ['documents/references/', 'Reference letters and referee permissions'],
      ['documents/projects/', 'Project writeups, architecture notes, hackathon proof'],
      ['documents/postings/', 'Manually saved postings from blocked pages'],
      ['documents/applications/', 'Per-application archives (<company>_<role>/)'],
      ['company-research/', '30-day cached company research JSON notes'],
      ['internships/', 'Watchlist template and saved internship notes'],
      ['email-sync/', 'Normalized inbox JSON exports for email-sync.js'],
      ['upskill/', 'Saved skill-gap heatmaps and study plans'],
    ];
    return (
      <DocsShell title={navEntry.title} description={navEntry.description} slug={slug}>
        <div className="doc-prose">
          <p>
            No <code>job-search/</code> directory is committed in the GitHub repository. Root
            starter folders contain only <code>README.md</code> guides and{' '}
            <code>*.example.*</code> templates. Running <code>npx placementkit install</code> or{' '}
            <code>add</code> inside your project creates your private gitignored{' '}
            <code>job-search/</code> workspace without overwriting existing files.
          </p>
          <div className="doc-table-wrap">
            <table className="doc-table">
              <thead>
                <tr>
                  <th>Folder</th>
                  <th>Purpose</th>
                </tr>
              </thead>
              <tbody>
                {folders.map(([dir, desc]) => (
                  <tr key={dir}>
                    <td><code>{dir}</code></td>
                    <td>{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </DocsShell>
    );
  }

  if (slug === 'agents') {
    return (
      <DocsShell title={navEntry.title} description={navEntry.description} slug={slug}>
        <AgentsDirectoryDoc />
      </DocsShell>
    );
  }

  if (slug === 'skills') {
    return (
      <DocsShell title={navEntry.title} description={navEntry.description} slug={slug}>
        <SkillsDirectoryDoc />
      </DocsShell>
    );
  }

  if (slug === 'mcp-server') {
    return (
      <DocsShell title={navEntry.title} description={navEntry.description} slug={slug}>
        <McpDirectoryDoc />
      </DocsShell>
    );
  }

  if (slug === 'cli-tools') {
    return (
      <DocsShell title={navEntry.title} description={navEntry.description} slug={slug}>
        <div className="doc-prose">
          <p>
            All {PLACEMENTKIT_DATA.tools.length} scripts under <code>tools/</code> run on Node.js
            18+ with zero external runtime dependencies.
          </p>
          <div className="doc-table-wrap">
            <table className="doc-table">
              <thead>
                <tr>
                  <th>Script</th>
                  <th>Purpose</th>
                </tr>
              </thead>
              <tbody>
                {PLACEMENTKIT_DATA.tools.map((t) => (
                  <tr key={t.name}>
                    <td><code>tools/{t.name}</code></td>
                    <td>{t.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </DocsShell>
    );
  }

  notFound();
}
