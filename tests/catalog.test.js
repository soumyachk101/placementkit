/**
 * [INPUT]: Uses node:test, node:assert/strict, os, path, package.json, lib/agents-registry.js, and lib/catalog.js.
 * [OUTPUT]: Verifies catalog integrity, kit coverage, skill search, agent registry paths, target lookup, matching, and selection.
 * [POS]: Regression suite for the modular skill catalog and multi-agent registry.
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const pkg = require('../package.json');
const { QUICK_PICKS, ALIASES, AGENTS } = require('../lib/agents-registry');
const {
  version,
  kits,
  skills,
  quickPicks,
  findSkills,
  getTargets,
  findTarget,
  matchTargets,
  selectTargets,
} = require('../lib/catalog');

const EXPECTED_SKILLS = [
  'pk-setup',
  'pk-scrape',
  'pk-internships',
  'pk-rank',
  'pk-safety',
  'pk-apply',
  'pk-salary',
  'pk-interview',
  'pk-outcome',
  'pk-upskill',
  'pk-sync',
];

const EXPECTED_KITS = {
  discover: ['pk-setup', 'pk-scrape', 'pk-internships', 'pk-rank', 'pk-safety'],
  apply: ['pk-apply', 'pk-salary'],
  track: ['pk-interview', 'pk-outcome', 'pk-upskill', 'pk-sync'],
};

test('catalog version, skills, and frontmatter contract match package.json', () => {
  assert.equal(version, pkg.version);
  assert.equal(skills.size, EXPECTED_SKILLS.length);
  for (const name of EXPECTED_SKILLS) {
    assert.ok(skills.has(name), `missing skill: ${name}`);
    const entry = skills.get(name);
    assert.equal(entry.name, name);
    assert.ok(entry.description.length > 20, `short description for ${name}`);
    assert.ok(entry.prompt.startsWith(`Use ${name}. `), `bad prompt prefix for ${name}`);
    assert.ok(entry.body.includes('## Example'), `missing Example section for ${name}`);
  }
});

test('kits are disjoint and cover every modular skill exactly once', () => {
  assert.equal(kits.length, 3);
  const seen = new Set();
  for (const kit of kits) {
    assert.ok(Object.prototype.hasOwnProperty.call(EXPECTED_KITS, kit.name), `unexpected kit: ${kit.name}`);
    assert.deepEqual(kit.skills, EXPECTED_KITS[kit.name]);
    assert.ok(typeof kit.task === 'string' && kit.task.length > 10);
    assert.equal(skills.has(kit.name), false, `kit name collides with skill: ${kit.name}`);
    for (const skillName of kit.skills) {
      assert.equal(seen.has(skillName), false, `repeated kit member: ${skillName}`);
      seen.add(skillName);
    }
  }
  assert.equal(seen.size, skills.size);
});

test('findSkills supports multi-word case-insensitive search and rejects blanks', () => {
  const cvMatches = findSkills('CV cover letter');
  assert.ok(cvMatches.some((skill) => skill.name === 'pk-apply'));

  const safetyMatches = findSkills('INJECTION robots');
  assert.deepEqual(safetyMatches.map((skill) => skill.name), ['pk-safety']);

  assert.deepEqual(findSkills('nonexistent-xyz-token'), []);
  assert.throws(() => findSkills('   '), /search term/i);
  assert.throws(() => findSkills(''), /search term/i);
});

test('agents registry stores only relative or ~/ paths with zero hardcoded homes', () => {
  assert.ok(AGENTS.length >= 30);
  const ids = new Set();
  for (const agent of AGENTS) {
    assert.equal(ids.has(agent.id), false, `duplicate id: ${agent.id}`);
    ids.add(agent.id);
    assert.equal(path.isAbsolute(agent.projectSkillsDir), false, `absolute project dir: ${agent.id}`);
    assert.equal(agent.projectSkillsDir.includes('..'), false, `traversal in project dir: ${agent.id}`);
    assert.equal(agent.projectSkillsDir.includes('\\'), false, `backslash in project dir: ${agent.id}`);
    if (agent.globalSkillsDir !== null) {
      assert.ok(agent.globalSkillsDir.startsWith('~/'), `global dir must use ~/: ${agent.id}`);
      assert.equal(agent.globalSkillsDir.includes('..'), false, `traversal in global dir: ${agent.id}`);
      assert.equal(agent.globalSkillsDir.includes('/Users/'), false);
      assert.equal(agent.globalSkillsDir.includes('/home/'), false);
    }
  }
  for (const [alias, targetId] of Object.entries(ALIASES)) {
    assert.equal(ids.has(alias), false, `alias shadows agent id: ${alias}`);
    assert.ok(ids.has(targetId), `alias points to unknown agent: ${targetId}`);
  }
});

test('getTargets orders quick picks first, keeps rest alphabetical, and expands home dynamically', () => {
  const targets = getTargets();
  assert.equal(targets.length, AGENTS.length);
  assert.deepEqual(quickPicks, QUICK_PICKS);
  assert.deepEqual(
    targets.slice(0, QUICK_PICKS.length).map((t) => t.id),
    QUICK_PICKS,
  );

  const rest = targets.slice(QUICK_PICKS.length).map((t) => t.name);
  const sortedRest = [...rest].sort((a, b) => a.localeCompare(b, 'en'));
  assert.deepEqual(rest, sortedRest);

  const home = os.homedir();
  const byId = new Map(targets.map((t) => [t.id, t]));
  assert.equal(byId.size, targets.length);
  assert.equal(byId.get('claude-code').globalSkillsDir, path.join(home, '.claude', 'skills'));
  assert.equal(byId.get('opencode').globalSkillsDir, path.join(home, '.config', 'opencode', 'skills'));
  assert.equal(byId.get('antigravity').projectSkillsDir, '.agent/skills');
  assert.equal(byId.get('antigravity').globalSkillsDir, path.join(home, '.gemini', 'antigravity', 'skills'));
  assert.equal(byId.get('devin').globalSkillsDir, null);
  assert.equal(byId.get('replit').globalSkillsDir, null);

  for (const target of targets) {
    assert.equal(target.projectSkillsDir.includes('..'), false);
    if (target.globalSkillsDir !== null) {
      assert.ok(target.globalSkillsDir.startsWith(home));
      assert.equal(target.globalSkillsDir.includes('..'), false);
    }
  }

  // Verify call-time os.homedir() expansion rather than module-load caching.
  const originalHomedir = os.homedir;
  const fakeHome = path.join(path.sep, 'virtual-home', 'student');
  os.homedir = () => fakeHome;
  try {
    const rebound = getTargets().find((t) => t.id === 'codex');
    assert.equal(rebound.globalSkillsDir, path.join(fakeHome, '.codex', 'skills'));
  } finally {
    os.homedir = originalHomedir;
  }

  // Returned entries are fresh copies.
  targets[0].name = 'Mutated';
  assert.equal(getTargets()[0].name, 'Claude Code');
});

test('findTarget resolves IDs, aliases, and 1-based numbers', () => {
  const targets = getTargets();
  assert.equal(findTarget('claude-code', targets).id, 'claude-code');
  assert.equal(findTarget('  CODEX  ', targets).id, 'codex');
  assert.equal(findTarget('claude', targets).id, 'claude-code');
  assert.equal(findTarget('copilot', targets).id, 'github-copilot');
  assert.equal(findTarget('gemini', targets).id, 'gemini-cli');
  assert.equal(findTarget('kiro', targets).id, 'kiro-cli');
  assert.equal(findTarget('qwen', targets).id, 'qwen-code');
  assert.equal(findTarget('kilocode', targets).id, 'kilo');
  assert.equal(findTarget('roocode', targets).id, 'roo');
  assert.equal(findTarget('agents', targets).id, 'universal');
  assert.equal(findTarget(1, targets).id, QUICK_PICKS[0]);
  assert.equal(findTarget('1', targets).id, QUICK_PICKS[0]);
  assert.equal(findTarget(String(targets.length), targets).id, targets[targets.length - 1].id);

  assert.equal(findTarget('0', targets), null);
  assert.equal(findTarget(String(targets.length + 1), targets), null);
  assert.equal(findTarget('does-not-exist', targets), null);
  assert.equal(findTarget('', targets), null);
  assert.equal(findTarget(null, targets), null);
});

test('matchTargets matches ids, names, multi-word terms, and aliases', () => {
  assert.ok(matchTargets('github').some((t) => t.id === 'github-copilot'));
  assert.deepEqual(matchTargets('code cli').map((t) => t.id), ['kimi-code-cli']);
  assert.deepEqual(matchTargets('roocode').map((t) => t.id), ['roo']);
  assert.deepEqual(matchTargets('   '), []);
  assert.deepEqual(matchTargets('zzznomatch'), []);
});

test('selectTargets handles comma lists, arrays, deduplication, and unknown rejections', () => {
  const picked = selectTargets('claude, 1, codex, kiro, copilot, claude-code');
  assert.deepEqual(picked.map((t) => t.id), ['claude-code', 'codex', 'kiro-cli', 'github-copilot']);

  const fromArray = selectTargets(['gemini', '2', 'codex']);
  assert.deepEqual(fromArray.map((t) => t.id), ['gemini-cli', 'codex']);

  assert.throws(() => selectTargets('claude, bogus-agent'), /bogus-agent/);
  assert.throws(() => selectTargets(''), /at least one/i);
  assert.throws(() => selectTargets(' , , '), /at least one/i);
  assert.throws(() => selectTargets([]), /at least one/i);
});
