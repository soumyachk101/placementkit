'use client';

import { useState } from 'react';
import Link from 'next/link';
import { PLACEMENTKIT_DATA } from '@/lib/data';
import { AgentLogo } from './AgentLogo';
import { CopyButton } from './CopyButton';

const HERO_AGENTS = [
  { id: 'claude-code', label: 'Claude Code', path: '.claude/skills' },
  { id: 'codex', label: 'Codex', path: '.codex/skills' },
  { id: 'antigravity', label: 'Antigravity', path: '.agent/skills' },
  { id: 'cursor', label: 'Cursor', path: '.cursor/skills' },
  { id: 'opencode', label: 'OpenCode', path: '.opencode/skills' },
] as const;

export function HeroInstallStage() {
  const [selectedId, setSelectedId] = useState<(typeof HERO_AGENTS)[number]['id']>('claude-code');
  const active = HERO_AGENTS.find((a) => a.id === selectedId) ?? HERO_AGENTS[0];
  const command = `npx placementkit add full --agent ${active.id} --yes`;

  return (
    <div className="pk-hero-stage" data-ui="true">
      <div className="pk-hero-stage-top">
        <div className="pk-hero-agent-tabs" role="tablist" aria-label="Choose your coding agent">
          {HERO_AGENTS.map((agent) => (
            <button
              key={agent.id}
              type="button"
              role="tab"
              aria-selected={selectedId === agent.id}
              className="pk-hero-agent-tab"
              onClick={() => setSelectedId(agent.id)}
            >
              <AgentLogo id={agent.id} />
              <span>{agent.label}</span>
            </button>
          ))}
        </div>

        <Link href="/docs/quickstart" className="pk-hero-docs-link">
          Read docs
          <span aria-hidden="true">&rarr;</span>
        </Link>
      </div>

      <div className="pk-hero-cmd-bar">
        <div className="pk-hero-cmd-code">
          <span className="pk-prompt-sigil" aria-hidden="true">$</span>
          <code>{command}</code>
        </div>
        <CopyButton text={command} label="Copy command" className="pk-hero-copy-btn" />
      </div>

      <div className="pk-hero-terminal-preview" aria-live="polite">
        <div className="pk-term-line">
          <span className="pk-term-ok">done</span>
          <span>Installed 11 modular skills to <code>{active.path}</code></span>
        </div>
        <div className="pk-term-line">
          <span className="pk-term-ok">done</span>
          <span>Verified safety guards, ATS search, PDF checks, and MCP server</span>
        </div>
        <div className="pk-term-line">
          <span className="pk-term-quiet">note</span>
          <span>v{PLACEMENTKIT_DATA.version}. Zero runtime dependencies. No account or cloud upload.</span>
        </div>
      </div>
    </div>
  );
}
