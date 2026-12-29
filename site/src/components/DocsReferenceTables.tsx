'use client';

import { useMemo, useState } from 'react';
import { PLACEMENTKIT_DATA } from '@/lib/data';
import { AgentLogo } from './AgentLogo';
import { CopyButton } from './CopyButton';

export function AgentsDirectoryDoc() {
  const [query, setQuery] = useState('');
  const quickSet = useMemo(() => new Set<string>(PLACEMENTKIT_DATA.quickPicks), []);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PLACEMENTKIT_DATA.agents.filter((a) => {
      if (!q) return true;
      return (
        a.id.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.projectSkillsDir.toLowerCase().includes(q)
      );
    });
  }, [query]);

  return (
    <div className="doc-prose">
      <p>
        <code>placementkit</code> supports {PLACEMENTKIT_DATA.agents.length} coding-agent targets.
        Devin and Replit install per project only because they have no global skills directory.
      </p>
      <div className="pk-docs-filter">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter agents by name, ID, or path..."
          aria-label="Filter agents"
        />
        <span>{rows.length} shown</span>
      </div>
      <div className="doc-table-wrap">
        <table className="doc-table">
          <thead>
            <tr>
              <th>Agent</th>
              <th>ID</th>
              <th>Project folder</th>
              <th>Global folder</th>
              <th>Install</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => {
              const cmd = `npx placementkit add discover --agent ${a.id} --yes`;
              return (
                <tr key={a.id}>
                  <td>
                    <span className="pk-agent-cell">
                      <AgentLogo id={a.id} />
                      <span>
                        {a.name}
                        {quickSet.has(a.id) ? ' *' : ''}
                      </span>
                    </span>
                  </td>
                  <td><code>{a.id}</code></td>
                  <td><code>{a.projectSkillsDir}</code></td>
                  <td>{a.globalSkillsDir ? <code>{a.globalSkillsDir}</code> : 'Project-only'}</td>
                  <td><CopyButton text={cmd} label="Copy" compact /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p>* Indicates a quick-pick target shown first in the interactive CLI picker.</p>
    </div>
  );
}

export function SkillsDirectoryDoc() {
  const [kit, setKit] = useState<string>('all');
  const skills = PLACEMENTKIT_DATA.skills.filter((s) => kit === 'all' || s.kit === kit);

  return (
    <div className="doc-prose">
      <p>
        Three disjoint field kits cover all 11 modular skills exactly once. Install one skill, a
        kit, or the full bundle.
      </p>
      <div className="pk-docs-pills" role="tablist">
        {['all', 'discover', 'apply', 'track'].map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kit === k}
            onClick={() => setKit(k)}
          >
            {k === 'all' ? 'All (11)' : k}
          </button>
        ))}
      </div>
      <div className="pk-docs-skill-list">
        {skills.map((s) => (
          <div key={s.name} className="pk-docs-skill-card">
            <div className="pk-docs-skill-head">
              <code>{s.name}</code>
              <span>{s.kit} kit</span>
            </div>
            <p>{s.description}</p>
            <div className="pk-docs-skill-prompt">
              <span>&ldquo;{s.prompt}&rdquo;</span>
              <CopyButton text={s.prompt} label="Copy prompt" compact />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function McpDirectoryDoc() {
  const [query, setQuery] = useState('');
  const tools = PLACEMENTKIT_DATA.mcpTools.filter((t) => {
    const q = query.trim().toLowerCase();
    return !q || t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
  });

  return (
    <div className="doc-prose">
      <p>
        The local stdio MCP server speaks JSON-RPC 2.0 over stdin and stdout. All diagnostic logs
        go strictly to stderr so framing never corrupts. Run{' '}
        <code>npx placementkit install --print-mcp-config</code> to print snippets with your exact
        installed path.
      </p>
      <div className="doc-code-block">
        <div className="doc-code-head">
          <span className="doc-code-lang">json (Claude Code / Antigravity / Cursor)</span>
          <CopyButton
            text={`{\n  "mcpServers": {\n    "placementkit": {\n      "command": "npx",\n      "args": ["-y", "placementkit", "mcp"]\n    }\n  }\n}`}
            label="Copy"
            compact
          />
        </div>
        <pre>
          <code>{`{
  "mcpServers": {
    "placementkit": {
      "command": "npx",
      "args": ["-y", "placementkit", "mcp"]
    }
  }
}`}</code>
        </pre>
      </div>
      <h2>All 23 MCP tools</h2>
      <div className="pk-docs-filter">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search MCP tools (e.g. pdf, salary, internship)..."
          aria-label="Search MCP tools"
        />
        <span>{tools.length} shown</span>
      </div>
      <div className="doc-table-wrap">
        <table className="doc-table">
          <thead>
            <tr>
              <th>Tool</th>
              <th>Description</th>
            </tr>
          </thead>
          <tbody>
            {tools.map((t) => (
              <tr key={t.name}>
                <td><code>{t.name}</code></td>
                <td>{t.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
