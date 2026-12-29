'use client';

import { useState } from 'react';
import Link from 'next/link';
import { PLACEMENTKIT_DATA } from '@/lib/data';
import { CopyButton } from './CopyButton';

const FEATURED_TOOLS = PLACEMENTKIT_DATA.mcpTools.slice(0, 6);

const CLIENTS = {
  claude: {
    label: 'Claude Code',
    hint: '~/.claude.json or .mcp.json',
    code: `{
  "mcpServers": {
    "placementkit": {
      "command": "node",
      "args": ["/abs/path/.claude/skills/placementkit/mcp/server.js"]
    }
  }
}`,
  },
  codex: {
    label: 'Codex',
    hint: '~/.codex/config.toml',
    code: `[mcp_servers.placementkit]
command = "node"
args = ["/abs/path/.codex/skills/placementkit/mcp/server.js"]`,
  },
  opencode: {
    label: 'OpenCode',
    hint: 'opencode.json',
    code: `{
  "mcp": {
    "placementkit": {
      "type": "local",
      "command": ["node", "/abs/path/.config/opencode/skills/placementkit/mcp/server.js"],
      "enabled": true
    }
  }
}`,
  },
  antigravity: {
    label: 'Antigravity',
    hint: 'mcp_config.json',
    code: `{
  "mcpServers": {
    "placementkit": {
      "command": "npx",
      "args": ["-y", "placementkit", "mcp"]
    }
  }
}`,
  },
} as const;

type ClientKey = keyof typeof CLIENTS;

export function McpPreview() {
  const [client, setClient] = useState<ClientKey>('claude');

  function openMcpPalette() {
    window.dispatchEvent(new CustomEvent('pk-open-palette', { detail: { filter: 'mcp' } }));
  }

  return (
    <section className="pk-band pk-band-mcp" id="mcp" aria-labelledby="mcp-title">
      <div className="pk-container">
        <div className="pk-split-head">
          <h2 id="mcp-title">Twenty-three local tools over stdio MCP</h2>
          <p className="pk-lead-copy">
            Wire placementkit directly to your agent over JSON-RPC 2.0 on stdin and stdout.
            Everything executes on your own machine with zero external telemetry.
          </p>
        </div>

        <div className="pk-mcp-split">
          <div className="pk-stage-backdrop pk-backdrop-mcp">
            <div className="pk-agent-ide pk-mcp-floating" data-ui="true">
              <div className="pk-ide-header">
                <div className="pk-ide-tabs" role="tablist" aria-label="MCP client setup">
                  {(Object.keys(CLIENTS) as ClientKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={client === key}
                      onClick={() => setClient(key)}
                    >
                      {CLIENTS[key].label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="pk-ide-body">
                <div className="pk-ide-code-head">
                  <span>{CLIENTS[client].hint}</span>
                  <CopyButton text={CLIENTS[client].code} label="Copy config" compact />
                </div>
                <pre className="pk-ide-pre">
                  <code>{CLIENTS[client].code}</code>
                </pre>
              </div>
            </div>
          </div>

          <div className="pk-mcp-highlights">
            <ul className="pk-mcp-clean-list">
              {FEATURED_TOOLS.map((tool) => (
                <li key={tool.name}>
                  <code>{tool.name}</code>
                  <span>{tool.description}</span>
                </li>
              ))}
            </ul>
            <div className="pk-eco-actions">
              <button type="button" className="pk-eco-btn" onClick={openMcpPalette}>
                Search all 23 tools
                <kbd className="pk-kbd-light">Cmd+K</kbd>
              </button>
              <Link href="/docs/mcp-server" className="pk-eco-link">
                MCP reference &rarr;
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
