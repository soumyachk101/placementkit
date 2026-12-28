/**
 * [INPUT]: Pure static data module; zero runtime or package dependencies.
 * [OUTPUT]: Exports { QUICK_PICKS, ALIASES, AGENTS } with 33 coding agents, project-relative skill dirs, and ~/ global templates.
 * [POS]: Authoritative target registry consumed by lib/catalog.js and CLI installers.
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
'use strict';

const QUICK_PICKS = Object.freeze([
  'claude-code',
  'codex',
  'cursor',
  'opencode',
  'antigravity',
  'gemini-cli',
  'github-copilot',
  'windsurf',
  'kiro-cli',
]);

const ALIASES = Object.freeze({
  claude: 'claude-code',
  copilot: 'github-copilot',
  gemini: 'gemini-cli',
  kiro: 'kiro-cli',
  qwen: 'qwen-code',
  kilocode: 'kilo',
  roocode: 'roo',
  agents: 'universal',
});

const RAW_AGENTS = [
  { id: 'claude-code', name: 'Claude Code', projectSkillsDir: '.claude/skills', globalSkillsDir: '~/.claude/skills' },
  { id: 'codex', name: 'Codex', projectSkillsDir: '.codex/skills', globalSkillsDir: '~/.codex/skills' },
  { id: 'cursor', name: 'Cursor', projectSkillsDir: '.cursor/skills', globalSkillsDir: '~/.cursor/skills' },
  { id: 'opencode', name: 'OpenCode', projectSkillsDir: '.opencode/skills', globalSkillsDir: '~/.config/opencode/skills' },
  { id: 'antigravity', name: 'Antigravity', projectSkillsDir: '.agent/skills', globalSkillsDir: '~/.gemini/antigravity/skills' },
  { id: 'gemini-cli', name: 'Gemini CLI', projectSkillsDir: '.gemini/skills', globalSkillsDir: '~/.gemini/skills' },
  { id: 'github-copilot', name: 'GitHub Copilot', projectSkillsDir: '.github/skills', globalSkillsDir: '~/.copilot/skills' },
  { id: 'windsurf', name: 'Windsurf', projectSkillsDir: '.windsurf/skills', globalSkillsDir: '~/.codeium/windsurf/skills' },
  { id: 'kiro-cli', name: 'Kiro CLI', projectSkillsDir: '.kiro/skills', globalSkillsDir: '~/.kiro/skills' },
  { id: 'cline', name: 'Cline', projectSkillsDir: '.cline/skills', globalSkillsDir: '~/.cline/skills' },
  { id: 'roo', name: 'Roo Code', projectSkillsDir: '.roo/skills', globalSkillsDir: '~/.roo/skills' },
  { id: 'kilo', name: 'Kilo Code', projectSkillsDir: '.kilocode/skills', globalSkillsDir: '~/.kilocode/skills' },
  { id: 'continue', name: 'Continue', projectSkillsDir: '.continue/skills', globalSkillsDir: '~/.continue/skills' },
  { id: 'amp', name: 'Amp', projectSkillsDir: '.agents/skills', globalSkillsDir: '~/.config/agents/skills' },
  { id: 'goose', name: 'Goose', projectSkillsDir: '.goose/skills', globalSkillsDir: '~/.config/goose/skills' },
  { id: 'qwen-code', name: 'Qwen Code', projectSkillsDir: '.qwen/skills', globalSkillsDir: '~/.qwen/skills' },
  { id: 'trae', name: 'Trae', projectSkillsDir: '.trae/skills', globalSkillsDir: '~/.trae/skills' },
  { id: 'zed', name: 'Zed', projectSkillsDir: '.zed/skills', globalSkillsDir: '~/.zed/skills' },
  { id: 'junie', name: 'Junie', projectSkillsDir: '.junie/skills', globalSkillsDir: '~/.junie/skills' },
  { id: 'augment', name: 'Augment', projectSkillsDir: '.augment/skills', globalSkillsDir: '~/.augment/skills' },
  { id: 'droid', name: 'Droid', projectSkillsDir: '.factory/skills', globalSkillsDir: '~/.factory/skills' },
  { id: 'warp', name: 'Warp', projectSkillsDir: '.warp/skills', globalSkillsDir: '~/.warp/skills' },
  { id: 'devin', name: 'Devin', projectSkillsDir: '.devin/skills', globalSkillsDir: null },
  { id: 'openhands', name: 'OpenHands', projectSkillsDir: '.openhands/skills', globalSkillsDir: '~/.openhands/skills' },
  { id: 'mistral-vibe', name: 'Mistral Vibe', projectSkillsDir: '.vibe/skills', globalSkillsDir: '~/.vibe/skills' },
  { id: 'kimi-code-cli', name: 'Kimi Code CLI', projectSkillsDir: '.kimi/skills', globalSkillsDir: '~/.kimi/skills' },
  { id: 'pi', name: 'Pi', projectSkillsDir: '.pi/skills', globalSkillsDir: '~/.pi/agent/skills' },
  { id: 'replit', name: 'Replit', projectSkillsDir: '.replit/skills', globalSkillsDir: null },
  { id: 'adal', name: 'AdaL', projectSkillsDir: '.adal/skills', globalSkillsDir: '~/.adal/skills' },
  { id: 'aider-desk', name: 'AiderDesk', projectSkillsDir: '.aider-desk/skills', globalSkillsDir: '~/.aider-desk/skills' },
  { id: 'qoder', name: 'Qoder', projectSkillsDir: '.qoder/skills', globalSkillsDir: '~/.qoder/skills' },
  { id: 'codebuddy', name: 'CodeBuddy', projectSkillsDir: '.codebuddy/skills', globalSkillsDir: '~/.codebuddy/skills' },
  { id: 'universal', name: 'Universal', projectSkillsDir: '.agents/skills', globalSkillsDir: '~/.agents/skills' },
];

const byId = new Map(RAW_AGENTS.map((agent) => [agent.id, Object.freeze(agent)]));

const AGENTS = Object.freeze([
  ...QUICK_PICKS.map((id) => byId.get(id)),
  ...RAW_AGENTS
    .filter((agent) => !QUICK_PICKS.includes(agent.id))
    .map((agent) => byId.get(agent.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'en')),
]);

module.exports = { QUICK_PICKS, ALIASES, AGENTS };
