#!/usr/bin/env node
// 득팩 스킬 등록: skills/<name>/SKILL.md → 에이전트별 사용자 스킬 폴더
//   Claude Code = ~/.claude/skills, Codex = ~/.codex/skills, Gemini CLI = ~/.gemini/skills
//   대상 = 홈에 그 에이전트 폴더가 있는 것. 하나도 없으면 셋 모두
//   npm i (전역, 프로젝트 모두) 의 postinstall, deukpack skill 명령이 부름
//   건너뜀 = DEUKPACK_NO_SKILL=1, 득팩 저장소 자체의 npm ci. postinstall 에서는 실패해도 설치를 막지 않음
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKILLS = ['deukpack', 'dptable', 'dpsql'];
const AGENTS = [
  { name: 'Claude Code', home: '.claude' },
  { name: 'Codex', home: '.codex' },
  { name: 'Gemini CLI', home: '.gemini' },
];

function registerSkill(homeDir = os.homedir()) {
  const present = AGENTS.filter((agent) => fs.existsSync(path.join(homeDir, agent.home)));
  const targets = present.length ? present : AGENTS;
  return targets.flatMap((agent) => SKILLS.map((name) => {
    const dir = path.join(homeDir, agent.home, 'skills', name);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'SKILL.md');
    fs.copyFileSync(path.join(ROOT, 'skills', name, 'SKILL.md'), target);
    return `${agent.name}: ${target}`;
  }));
}

module.exports = { registerSkill };

if (require.main === module) {
  const postinstall = process.argv.includes('--postinstall');
  if (process.env.DEUKPACK_NO_SKILL === '1') process.exit(0);
  // 득팩 저장소 자체의 npm ci = 패키지 설치가 아님
  if (postinstall && process.env.INIT_CWD && path.resolve(process.env.INIT_CWD) === path.resolve(ROOT)) process.exit(0);
  try {
    for (const line of registerSkill()) console.log(`[deukpack] skill registered: ${line}`);
    console.log('[deukpack] tell your agent: "use the deukpack skill" for IDL, "use dptable" for table readers or "use dpsql" for typed queries');
  } catch (error) {
    console.warn(`[deukpack] skill not registered (${error.message}); run: deukpack skill`);
    if (!postinstall) process.exit(1);
  }
}
