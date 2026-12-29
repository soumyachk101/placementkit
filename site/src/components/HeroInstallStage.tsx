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
        </Link>
      </div>

      <div className="pk-hero-cmd-bar">
        <div className="pk-hero-cmd-code">
          <span className="pk-prompt-sigil" aria-hidden="true">$</span>
          <code>{command}</code>
        </div>
        <CopyButton text={command} label="Copy command" className="pk-hero-copy-btn" />
      </div>

      <div className="pk-hero-stage-foot" aria-live="polite">
        <span>
          Installs 11 skills into <code>{active.path}</code>
        </span>
        <span className="pk-hero-foot-meta">
          v{PLACEMENTKIT_DATA.version} · Zero runtime dependencies · Local only
        </span>
      </div>
    </div>
  );
}
