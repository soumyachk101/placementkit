'use client';

import { useState } from 'react';
import Link from 'next/link';
import { PLACEMENTKIT_DATA } from '@/lib/data';
import { AgentLogo } from './AgentLogo';
import { CopyButton } from './CopyButton';

const FLAGSHIP_IDS = [
  'claude-code',
  'codex',
  'antigravity',
  'cursor',
  'opencode',
  'gemini-cli',
] as const;

type FlagshipId = (typeof FLAGSHIP_IDS)[number];

const AGENT_META: Record<
  FlagshipId,
  {
    tagline: string;
    configFile: string;
    mcpSnippet: string;
    starterPrompt: string;
  }
> = {
  'claude-code': {
    tagline: 'Native slash-ready skills and local stdio MCP tools inside Claude Code.',
    configFile: '~/.claude.json or .mcp.json',
    mcpSnippet: `{
  "mcpServers": {
    "placementkit": {
      "command": "node",
      "args": ["/abs/path/.claude/skills/placementkit/mcp/server.js"]
    }
  }
}`,
    starterPrompt:
      'Use pk-setup to turn my pasted CV into job-search/profile.md and flag any missing internship dates.',
  },
  codex: {
    tagline: 'TOML MCP config and project-local skill directories built for Codex CLI.',
    configFile: '~/.codex/config.toml',
    mcpSnippet: `[mcp_servers.placementkit]
command = "node"
args = ["/abs/path/.codex/skills/placementkit/mcp/server.js"]`,
    starterPrompt:
      'Use pk-internships to check my watchlist for paid Summer 2027 roles and guard every listing before ranking.',
  },
  antigravity: {
    tagline: 'Drops cleanly into .agent/skills with zero-setup npx stdio MCP access.',
    configFile: 'mcp_config.json',
    mcpSnippet: `{
  "mcpServers": {
    "placementkit": {
      "command": "npx",
      "args": ["-y", "placementkit", "mcp"]
    }
  }
}`,
    starterPrompt:
      'Use pk-rank to shortlist my saved postings against my real projects, work auth, and preferred locations.',
  },
  cursor: {
    tagline: 'Keep CV LaTeX files and placementkit skills side by side inside Cursor.',
    configFile: '.cursor/mcp.json',
    mcpSnippet: `{
  "mcpServers": {
    "placementkit": {
      "command": "npx",
      "args": ["-y", "placementkit", "mcp"]
    }
  }
}`,
    starterPrompt:
      'Use pk-apply to tailor cv/main.tex for this guarded posting without inventing any metrics or tools.',
  },
  opencode: {
    tagline: 'Local MCP registration and global skills ready out of the box for OpenCode.',
    configFile: 'opencode.json',
    mcpSnippet: `{
  "mcp": {
    "placementkit": {
      "type": "local",
      "command": ["node", "/abs/path/.config/opencode/skills/placementkit/mcp/server.js"],
      "enabled": true
    }
  }
}`,
    starterPrompt:
      'Use pk-safety to sanitize this job description before we score fit or draft a cover letter.',
  },
  'gemini-cli': {
    tagline: 'Works cleanly inside .gemini/skills with full local helper script access.',
    configFile: '~/.gemini/settings.json',
    mcpSnippet: `{
  "mcpServers": {
    "placementkit": {
      "command": "npx",
      "args": ["-y", "placementkit", "mcp"]
    }
  }
}`,
    starterPrompt:
      'Use pk-interview to build a stage-specific prep pack from my archived application folder.',
  },
};

const agentMap = new Map(PLACEMENTKIT_DATA.agents.map((a) => [a.id, a]));
const flagshipSet = new Set<string>(FLAGSHIP_IDS);
const ecosystemAgents = PLACEMENTKIT_DATA.agents.filter((a) => !flagshipSet.has(a.id));

export function AgentsShowcase() {
  const [selected, setSelected] = useState<FlagshipId>('antigravity');
  const [codeTab, setCodeTab] = useState<'install' | 'mcp' | 'prompt'>('install');
  const [marqueePaused, setMarqueePaused] = useState<boolean>(false);

  const agent = agentMap.get(selected)!;
  const meta = AGENT_META[selected];
  const installCmd = `npx placementkit add discover --agent ${agent.id} --yes`;

  function openAgentPalette() {
    window.dispatchEvent(new CustomEvent('pk-open-palette', { detail: { filter: 'agents' } }));
  }

  return (
    <section className="pk-band pk-band-agents" id="agents" aria-labelledby="agents-title">
      <div className="pk-container">
        <div className="pk-split-head">
          <h2 id="agents-title">Meet you inside the editor you already trust</h2>
          <p className="pk-lead-copy">
            No new web app, no second login, no pasting your resume into a stranger&rsquo;s dashboard.
            Pick your coding agent and placementkit speaks its native folder layout.
          </p>
        </div>

        {/* Sculpted Photographic Backdrop Stage + Crisp Floating Light Studio Card */}
        <div className="pk-stage-backdrop pk-backdrop-agents">
          <div className="pk-floating-studio" data-ui="true">
            <div className="pk-studio-rail" role="tablist" aria-label="Flagship coding agents">
              {FLAGSHIP_IDS.map((id) => {
                const entry = agentMap.get(id)!;
                const isSelected = selected === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`pk-studio-agent${isSelected ? ' is-active' : ''}`}
                    onClick={() => setSelected(id)}
                  >
                    <span className="pk-studio-agent-logo" aria-hidden="true">
                      <AgentLogo id={id} />
                    </span>
                    <span className="pk-studio-agent-copy">
                      <span className="pk-studio-agent-name">{entry.name}</span>
                      <span className="pk-studio-agent-path">{entry.projectSkillsDir}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pk-studio-canvas">
              <div className="pk-studio-head">
                <div className="pk-studio-identity">
                  <span className="pk-studio-head-logo" aria-hidden="true">
                    <AgentLogo id={selected} />
                  </span>
                  <div>
                    <strong>{agent.name}</strong>
                    <p>{meta.tagline}</p>
                  </div>
                </div>

                <div className="pk-studio-tabs" role="tablist" aria-label="Snippet view">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={codeTab === 'install'}
                    onClick={() => setCodeTab('install')}
                  >
                    Install
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={codeTab === 'mcp'}
                    onClick={() => setCodeTab('mcp')}
                  >
                    MCP config
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={codeTab === 'prompt'}
                    onClick={() => setCodeTab('prompt')}
                  >
                    First prompt
                  </button>
                </div>
              </div>

              <div className="pk-studio-body">
                {codeTab === 'install' && (
                  <>
                    <div className="pk-studio-code">
                      <div className="pk-studio-code-bar">
                        <span>Workspace root</span>
                        <CopyButton text={installCmd} label="Copy command" compact />
                      </div>
                      <pre>
                        <code>{installCmd}</code>
                      </pre>
                    </div>
                    <dl className="pk-studio-paths">
                      <div>
                        <dt>Project folder</dt>
                        <dd><code>{agent.projectSkillsDir}</code></dd>
                      </div>
                      <div>
                        <dt>Global folder</dt>
                        <dd><code>{agent.globalSkillsDir ?? 'Project-only'}</code></dd>
                      </div>
                    </dl>
                  </>
                )}

                {codeTab === 'mcp' && (
                  <div className="pk-studio-code">
                    <div className="pk-studio-code-bar">
                      <span>{meta.configFile}</span>
                      <CopyButton text={meta.mcpSnippet} label="Copy config" compact />
                    </div>
                    <pre>
                      <code>{meta.mcpSnippet}</code>
                    </pre>
                  </div>
                )}

                {codeTab === 'prompt' && (
                  <div className="pk-studio-code">
                    <div className="pk-studio-code-bar">
                      <span>Paste into {agent.name}</span>
                      <CopyButton text={meta.starterPrompt} label="Copy prompt" compact />
                    </div>
                    <p className="pk-studio-prompt-text">&ldquo;{meta.starterPrompt}&rdquo;</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="pk-eco-strip">
          <div className="pk-eco-head">
            <p className="pk-eco-note">
              Plus 27 more supported targets across terminal CLIs, editor extensions, and universal{' '}
              <code>.agents/skills</code>.
            </p>
            <div className="pk-eco-actions">
              <button
                type="button"
                className="pk-motion-toggle"
                onClick={() => setMarqueePaused((p) => !p)}
                aria-pressed={marqueePaused}
              >
                {marqueePaused ? 'Play strip' : 'Pause strip'}
              </button>
              <button type="button" className="pk-eco-btn" onClick={openAgentPalette}>
                Search all 33 agents
                <kbd className="pk-kbd-light">Cmd+K</kbd>
              </button>
              <Link href="/docs/agents" className="pk-eco-link">
                Full directory
              </Link>
            </div>
          </div>

          <div
            className={`pk-marquee-mask${marqueePaused ? ' is-paused' : ''}`}
            aria-label="Additional supported coding agents"
          >
            <div className="pk-marquee-track">
              {[...ecosystemAgents, ...ecosystemAgents].map((entry, idx) => (
                <button
                  key={`${entry.id}-${idx}`}
                  type="button"
                  className="pk-marquee-chip"
                  onClick={openAgentPalette}
                  aria-label={`${entry.name} (${entry.projectSkillsDir}). Search all 33 agents.`}
                  tabIndex={idx < ecosystemAgents.length ? 0 : -1}
                >
                  <AgentLogo id={entry.id} />
                  <span>{entry.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
