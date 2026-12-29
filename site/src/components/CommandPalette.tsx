'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PLACEMENTKIT_DATA } from '@/lib/data';
import { ALL_DOCS_NAV } from '@/lib/docs-nav';
import { AgentLogo } from './AgentLogo';

export type PaletteFilter = 'all' | 'docs' | 'agents' | 'skills' | 'mcp';

interface PaletteItem {
  id: string;
  category: 'docs' | 'agents' | 'skills' | 'mcp';
  title: string;
  subtitle: string;
  href?: string;
  copyText?: string;
  agentId?: string;
}

interface CommandPaletteProps {
  open: boolean;
  initialFilter?: PaletteFilter;
  onClose: () => void;
}

export function CommandPalette({
  open,
  initialFilter = 'all',
  onClose,
}: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PaletteFilter>(initialFilter);
  const [activeIndex, setActiveIndex] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setFilter(initialFilter);
    setActiveIndex(0);
  }, [initialFilter, open]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.clearTimeout(id);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const docs: PaletteItem[] = ALL_DOCS_NAV.map((doc) => ({
      id: `doc-${doc.slug}`,
      category: 'docs',
      title: doc.title,
      subtitle: doc.description,
      href: doc.href,
    }));
    const agents: PaletteItem[] = PLACEMENTKIT_DATA.agents.map((a) => {
      const cmd = `npx placementkit add discover --agent ${a.id} --yes`;
      return {
        id: `agent-${a.id}`,
        category: 'agents',
        title: a.name,
        subtitle: a.globalSkillsDir ? `${a.projectSkillsDir}  |  ${a.globalSkillsDir}` : `${a.projectSkillsDir} (project-only)`,
        copyText: cmd,
        agentId: a.id,
      };
    });
    const skills: PaletteItem[] = PLACEMENTKIT_DATA.skills.map((s) => ({
      id: `skill-${s.name}`,
      category: 'skills',
      title: s.name,
      subtitle: `${s.kit} kit. ${s.description}`,
      href: '/docs/skills',
      copyText: `npx placementkit add ${s.name} --agent claude-code --yes`,
    }));
    const mcp: PaletteItem[] = PLACEMENTKIT_DATA.mcpTools.map((m) => ({
      id: `mcp-${m.name}`,
      category: 'mcp',
      title: m.name,
      subtitle: m.description,
      href: '/docs/mcp-server',
    }));
    return [...docs, ...agents, ...skills, ...mcp];
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems
      .filter((item) => filter === 'all' || item.category === filter)
      .filter(
        (item) =>
          !q ||
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          (item.agentId && item.agentId.toLowerCase().includes(q))
      )
      .slice(0, filter === 'agents' ? 35 : 28);
  }, [allItems, filter, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, filter]);

  async function activateItem(item: PaletteItem) {
    if (item.category === 'agents' && item.copyText) {
      try {
        await navigator.clipboard.writeText(item.copyText);
      } catch {
        // noop
      }
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId(null), 1400);
      return;
    }
    if (item.href) {
      onClose();
      router.push(item.href);
    }
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        activateItem(filtered[activeIndex]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  const tabs: { id: PaletteFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'docs', label: 'Docs' },
    { id: 'agents', label: 'Agents (33)' },
    { id: 'skills', label: 'Skills (11)' },
    { id: 'mcp', label: 'MCP (23)' },
  ];

  return (
    <div
      className="pk-palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Search documentation, agents, skills, and MCP tools"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pk-palette-panel">
        <div className="pk-palette-search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="1.9" />
            <path d="M16.5 16.5L21 21" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search docs, coding agents, skills, or MCP tools..."
            autoComplete="off"
          />
          <button type="button" className="pk-palette-esc" onClick={onClose}>
            Esc
          </button>
        </div>

        <div className="pk-palette-tabs" role="tablist">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <ul className="pk-palette-results" role="listbox">
          {filtered.length === 0 ? (
            <li className="pk-palette-empty">
              No matches for &ldquo;{query}&rdquo;. Try searching for <code>guard</code>,{' '}
              <code>antigravity</code>, or <code>internship</code>.
            </li>
          ) : (
            filtered.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`pk-palette-row${idx === activeIndex ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => activateItem(item)}
                >
                  <span className="pk-palette-icon" aria-hidden="true">
                    {item.agentId ? (
                      <AgentLogo id={item.agentId} />
                    ) : item.category === 'docs' ? (
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                        <path
                          d="M3.5 2.5h6l3 3v8h-9v-11z"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinejoin="round"
                        />
                        <path d="M5.5 8h5M5.5 10.5h3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                      </svg>
                    ) : item.category === 'skills' ? (
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                        <path d="M8 2l5 3v6l-5 3-5-3V5l5-3z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                        <path d="M4.5 5.5L2 8l2.5 2.5M11.5 5.5L14 8l-2.5 2.5M9.5 3.5l-3 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </span>
                  <span className="pk-palette-text">
                    <span className="pk-palette-title">{item.title}</span>
                    <span className="pk-palette-sub">{item.subtitle}</span>
                  </span>
                  <span className="pk-palette-action">
                    {copiedId === item.id
                      ? 'Copied'
                      : item.category === 'agents'
                        ? 'Copy install'
                        : 'Open'}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>

        <div className="pk-palette-foot">
          <span>Arrows to move</span>
          <span>Enter to open or copy install command</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
}
