import Link from 'next/link';
import { DocsShell } from '@/components/DocsShell';
import { ALL_DOCS_NAV, DOC_GROUPS } from '@/lib/docs-nav';
import { CopyButton } from '@/components/CopyButton';
import { PLACEMENTKIT_DATA } from '@/lib/data';

export default function DocsOverviewPage() {
  return (
    <DocsShell
      title="placementkit Documentation"
      description={`Complete reference for placementkit v${PLACEMENTKIT_DATA.version}: setup, internship finder, safety guards, 11 skills, 19 local helpers, 33 coding agents, and the 23-tool stdio MCP server.`}
      slug="overview"
    >
      <div className="doc-prose">
        <p>
          Every command, guard rule, and reference guide below comes directly from the repository
          and zero-dependency npm package. No <code>job-search/</code> directory is committed in
          git: running <code>npx placementkit install</code> or <code>add</code> creates your
          private local workspace on your own machine.
        </p>

        <div className="doc-code-block">
          <div className="doc-code-head">
            <span className="doc-code-lang">sh</span>
            <CopyButton text="npx placementkit install --print-mcp-config" label="Copy" compact />
          </div>
          <pre>
            <code>{`npx placementkit
npx placementkit install --print-mcp-config
npx placementkit doctor`}</code>
          </pre>
        </div>

        {DOC_GROUPS.map((group) => (
          <section key={group} className="pk-docs-index-section">
            <h2>{group}</h2>
            <div className="pk-docs-card-grid">
              {ALL_DOCS_NAV.filter((i) => i.group === group).map((item) => (
                <Link key={item.slug} href={item.href} className="pk-docs-index-card">
                  <strong>{item.title}</strong>
                  <span>{item.description}</span>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </DocsShell>
  );
}
