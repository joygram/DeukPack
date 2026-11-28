#!/usr/bin/env node
// 득팩 스킬 등록: skills/deukpack/SKILL.md → ~/.claude/skills/deukpack/SKILL.md
//   npm i -g deukpack 의 postinstall (전역 설치일 때만), deukpack skill 명령이 부름
//   건너뜀 = DEUKPACK_NO_SKILL=1. postinstall 에서는 실패해도 설치를 막지 않음
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const SOURCE = path.join(__dirname, '..', 'skills', 'deukpack', 'SKILL.md');

function registerSkill() {
  const dir = path.join(os.homedir(), '.claude', 'skills', 'deukpack');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, 'SKILL.md');
  fs.copyFileSync(SOURCE, target);
  return target;
}

module.exports = { registerSkill };

if (require.main === module) {
  const postinstall = process.argv.includes('--postinstall');
  if (process.env.DEUKPACK_NO_SKILL === '1') process.exit(0);
  // postinstall = 전역 설치일 때만 (프로젝트 의존성 설치, 저장소 npm ci 는 건너뜀)
  if (postinstall && process.env.npm_config_global !== 'true') process.exit(0);
  try {
    console.log(`[deukpack] skill registered: ${registerSkill()}`);
  } catch (error) {
    console.warn(`[deukpack] skill not registered (${error.message}); run: deukpack skill`);
    if (!postinstall) process.exit(1);
  }
}
