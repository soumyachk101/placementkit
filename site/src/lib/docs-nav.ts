import { REFERENCE_DOCS } from './docs-data';

export interface DocNavItem {
  slug: string;
  title: string;
  description: string;
  group: 'Get Started' | 'Core Workflow' | 'Reference';
  href: string;
}

export const STATIC_DOC_ITEMS: DocNavItem[] = [
  {
    slug: 'quickstart',
    title: 'Quick Start & CLI',
    description: 'Install placementkit, run the interactive picker, and verify your machine with doctor.',
    group: 'Get Started',
    href: '/docs/quickstart',
  },
  {
    slug: 'workspace-folders',
    title: 'Workspace Folders',
    description: 'Understand starter template folders vs. your private gitignored job-search workspace.',
    group: 'Get Started',
    href: '/docs/workspace-folders',
  },
  {
    slug: 'agents',
    title: '33 Coding Agents',
    description: 'Every supported agent ID, alias, project folder, and global install directory.',
    group: 'Reference',
    href: '/docs/agents',
  },
  {
    slug: 'skills',
    title: '11 Modular Skills',
    description: 'All three field kits, skill summaries, and copy-ready starter prompts.',
    group: 'Reference',
    href: '/docs/skills',
  },
  {
    slug: 'cli-tools',
    title: '19 CLI Helpers',
    description: 'Zero-dependency Node.js scripts under tools/ for scraping, guarding, ranking, and PDFs.',
    group: 'Reference',
    href: '/docs/cli-tools',
  },
  {
    slug: 'mcp-server',
    title: 'MCP Server (23 Tools)',
    description: 'Connect Claude Code, Codex, OpenCode, or Antigravity over local stdio JSON-RPC 2.0.',
    group: 'Reference',
    href: '/docs/mcp-server',
  },
];

export const ALL_DOCS_NAV: DocNavItem[] = [
  ...STATIC_DOC_ITEMS.filter((i) => i.group === 'Get Started'),
  ...REFERENCE_DOCS.map((doc) => ({
    slug: doc.slug,
    title: doc.title,
    description: doc.description,
    group: 'Core Workflow' as const,
    href: `/docs/${doc.slug}`,
  })),
  ...STATIC_DOC_ITEMS.filter((i) => i.group === 'Reference'),
];

export const DOC_GROUPS: Array<'Get Started' | 'Core Workflow' | 'Reference'> = [
  'Get Started',
  'Core Workflow',
  'Reference',
];

export function getPrevNextDoc(slug: string): { prev: DocNavItem | null; next: DocNavItem | null } {
  const idx = ALL_DOCS_NAV.findIndex((d) => d.slug === slug);
  if (idx === -1) return { prev: null, next: null };
  return {
    prev: idx > 0 ? ALL_DOCS_NAV[idx - 1] : null,
    next: idx < ALL_DOCS_NAV.length - 1 ? ALL_DOCS_NAV[idx + 1] : null,
  };
}
