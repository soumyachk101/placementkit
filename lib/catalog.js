/**
 * [INPUT]: Reads package.json, kits.json, skills/index.json, skills/<name>/SKILL.md, and lib/agents-registry.js.
 * [OUTPUT]: Exports { version, kits, skills, quickPicks, findSkills, getTargets, findTarget, matchTargets, selectTargets }.
 * [POS]: Single validated catalog backing modular skill discovery, field kits, and multi-agent install target resolution.
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { QUICK_PICKS, ALIASES, AGENTS } = require('./agents-registry');

const ROOT = path.resolve(__dirname, '..');
const SLUG_RE = /^[a-z]+(?:-[a-z]+)*$/;
const AGENT_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const INDEX_NUMBER_RE = /^[1-9]\d*$/;

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replaceAll('\r\n', '\n');
}

function readJson(relPath) {
  return JSON.parse(readText(relPath));
}

function isSafeRelativeDir(dir) {
  if (typeof dir !== 'string' || !dir.trim()) return false;
  if (dir.includes('\0') || dir.includes('\\')) return false;
  if (dir.startsWith('/') || /^[a-zA-Z]:/.test(dir)) return false;
  const parts = dir.split('/');
  return parts.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

function validateRegistry() {
  if (!Array.isArray(AGENTS) || !AGENTS.length) {
    throw new Error('Empty agent registry.');
  }
  const byId = new Map();
  for (const agent of AGENTS) {
    if (!agent || !AGENT_ID_RE.test(agent.id) || typeof agent.name !== 'string' || !agent.name.trim()) {
      throw new Error('Invalid agent entry: ' + String(agent && agent.id));
    }
    if (byId.has(agent.id)) {
      throw new Error('Duplicate agent id: ' + agent.id);
    }
    if (!isSafeRelativeDir(agent.projectSkillsDir)) {
      throw new Error('Invalid projectSkillsDir for ' + agent.id + ': ' + String(agent.projectSkillsDir));
    }
    if (agent.globalSkillsDir !== null) {
      if (typeof agent.globalSkillsDir !== 'string' || !agent.globalSkillsDir.startsWith('~/')) {
        throw new Error('Invalid globalSkillsDir for ' + agent.id + ': ' + String(agent.globalSkillsDir));
      }
      if (!isSafeRelativeDir(agent.globalSkillsDir.slice(2))) {
        throw new Error('Unsafe globalSkillsDir for ' + agent.id + ': ' + agent.globalSkillsDir);
      }
    }
    byId.set(agent.id, agent);
  }
  for (const id of QUICK_PICKS) {
    if (!byId.has(id)) {
      throw new Error('Quick pick missing from registry: ' + id);
    }
  }
  for (const [alias, targetId] of Object.entries(ALIASES)) {
    if (!AGENT_ID_RE.test(alias) || byId.has(alias) || !byId.has(targetId)) {
      throw new Error('Invalid agent alias: ' + alias + ' -> ' + targetId);
    }
  }
  return byId;
}

function loadSkill(entry, version) {
  const { name, version: pin, files } = entry || {};
  if (!SLUG_RE.test(name) || pin !== version || !Array.isArray(files) || files.length !== 1 || files[0] !== 'SKILL.md') {
    throw new Error('Inconsistent skill index entry: ' + String(name));
  }
  const raw = readText(path.join('skills', name, 'SKILL.md'));
  const match = raw.match(/^---\n([\s\S]+?)\n---\n([\s\S]*)$/);
  if (!match) {
    throw new Error('Missing YAML frontmatter for ' + name);
  }
  const [, header, body] = match;
  const frontName = (header.match(/^name: +(\S+)$/m) || [])[1];
  const description = ((header.match(/^description: +(.+)$/m) || [])[1] || '').trim();
  const prompt = (body.match(/^## Example\n\n(Use .+)$/m) || [])[1];
  if (frontName !== name || !description || !prompt || !prompt.startsWith('Use ' + name + '. ')) {
    throw new Error('Check the name, description, and example prompt for ' + name);
  }
  return { name, description, prompt, body: body.trim() };
}

function validateKits(kits, skillMap) {
  if (!Array.isArray(kits) || !kits.length) {
    throw new Error('Empty field kit list.');
  }
  const kitIds = new Set();
  const assigned = new Set();
  for (const kit of kits) {
    if (!kit || !SLUG_RE.test(kit.name) || kitIds.has(kit.name) || skillMap.has(kit.name)) {
      throw new Error('Invalid field kit: ' + String(kit && kit.name));
    }
    if (typeof kit.task !== 'string' || !kit.task.trim()) {
      throw new Error('Missing task summary for field kit: ' + kit.name);
    }
    if (!Array.isArray(kit.skills) || !kit.skills.length) {
      throw new Error('Field kit has no skills: ' + kit.name);
    }
    kitIds.add(kit.name);
    for (const skillName of kit.skills) {
      if (!skillMap.has(skillName) || assigned.has(skillName)) {
        throw new Error('Unknown or repeated kit member: ' + String(skillName));
      }
      assigned.add(skillName);
    }
  }
  if (assigned.size !== skillMap.size) {
    throw new Error('Every skill must belong to a kit.');
  }
}

const { version } = readJson('package.json');
const kits = readJson('kits.json');
const indexDoc = readJson('skills/index.json');
const rows = Array.isArray(indexDoc && indexDoc.skills)
  ? indexDoc.skills.map((entry) => loadSkill(entry, version))
  : [];
const skills = new Map(rows.map((row) => [row.name, row]));
if (!rows.length || skills.size !== rows.length) {
  throw new Error('Empty or duplicate skill index.');
}
validateKits(kits, skills);
validateRegistry();

const quickPicks = Object.freeze([...QUICK_PICKS]);
const aliasesByTarget = new Map();
for (const [alias, targetId] of Object.entries(ALIASES)) {
  if (!aliasesByTarget.has(targetId)) aliasesByTarget.set(targetId, []);
  aliasesByTarget.get(targetId).push(alias);
}

function findSkills(query) {
  if (typeof query !== 'string') {
    throw new Error('Enter a search term, for example "resume".');
  }
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    throw new Error('Enter a search term, for example "resume".');
  }
  return rows.filter(({ name, description }) => {
    const text = (name + ' ' + description).toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function expandHome(template, home) {
  if (template === null) return null;
  const relParts = template.slice(2).split('/');
  return path.join(home, ...relParts);
}

function getTargets() {
  const byId = validateRegistry();
  const home = os.homedir();
  const ordered = [
    ...QUICK_PICKS.map((id) => byId.get(id)),
    ...AGENTS.filter((agent) => !QUICK_PICKS.includes(agent.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'en')),
  ];
  return ordered.map((agent) => ({
    id: agent.id,
    name: agent.name,
    projectSkillsDir: agent.projectSkillsDir,
    globalSkillsDir: expandHome(agent.globalSkillsDir, home),
  }));
}

function findTarget(input, list) {
  const targets = Array.isArray(list) ? list : getTargets();
  if (input === null || input === undefined) return null;
  const raw = String(input).trim().toLowerCase();
  if (!raw) return null;

  if (INDEX_NUMBER_RE.test(raw)) {
    const idx = Number(raw);
    if (Number.isSafeInteger(idx) && idx >= 1 && idx <= targets.length) {
      return targets[idx - 1];
    }
    return null;
  }

  const direct = targets.find((target) => target.id === raw);
  if (direct) return direct;

  if (Object.prototype.hasOwnProperty.call(ALIASES, raw)) {
    const aliasedId = ALIASES[raw];
    return targets.find((target) => target.id === aliasedId) || null;
  }

  return null;
}

function matchTargets(query, list) {
  const targets = Array.isArray(list) ? list : getTargets();
  if (typeof query !== 'string') return [];
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  return targets.filter((target) => {
    const targetAliases = aliasesByTarget.get(target.id) || [];
    const text = (target.id + ' ' + target.name + ' ' + targetAliases.join(' ')).toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function selectTargets(input, list) {
  const targets = Array.isArray(list) ? list : getTargets();
  let tokens;
  if (typeof input === 'string') {
    tokens = input.split(',').map((part) => part.trim()).filter(Boolean);
  } else if (Array.isArray(input)) {
    tokens = input.map((part) => String(part ?? '').trim()).filter(Boolean);
  } else {
    throw new Error('Provide a comma-separated list or array of targets.');
  }
  if (!tokens.length) {
    throw new Error('Select at least one target agent.');
  }

  const seen = new Set();
  const resolved = [];
  for (const token of tokens) {
    const target = findTarget(token, targets);
    if (!target) {
      throw new Error('Unknown target agent: ' + token);
    }
    if (!seen.has(target.id)) {
      seen.add(target.id);
      resolved.push(target);
    }
  }
  return resolved;
}

module.exports = {
  version,
  kits,
  skills,
  quickPicks,
  findSkills,
  getTargets,
  findTarget,
  matchTargets,
  selectTargets,
};
