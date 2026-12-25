// 원격 linux 실행 (선택, 각자 환경): 게이트 스테이지를 자기 빌드 에이전트의 POST /exec 로 보내 명령 실행,
// 실행 중 바뀐 파일(out/ 등)을 로컬 스테이지에 풀고 stdout, stderr, 종료 코드를 그대로 돌려줌.
//   node agent-exec.mjs root <alias>                       → 미러 절대 경로 출력
//   node agent-exec.mjs exec <alias> <stage> <argv.json> [fresh]  → fresh: 원격 스테이지를 비우고 지금 스테이지를 올림, 없으면 올리지 않음
// 에이전트 API: GET /exec-root → 미러 경로, POST /exec?root&cwd&argv[&fresh] (본문 tar.gz) → { code, stdout, stderr, changed }
// 설정: DEUKPACK_AGENTS_FILE 또는 BUILD_AGENTS_FILE (기본 ~/.config/deuk-build-agent/agents.json) { "<alias>": { "host", "token" } } — 저장소 밖, 커밋 금지
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [mode, alias, stage, argvFile, fresh] = process.argv.slice(2);
const shared = join(homedir(), '.config', 'deuk-build-agent', 'agents.json');
const legacy = join(homedir(), '.config', 'deukpack', 'agents.json');
const override = process.env.DEUKPACK_AGENTS_FILE || process.env.BUILD_AGENTS_FILE;
const agentsFile = override || shared;
const agents = existsSync(agentsFile) ? JSON.parse(readFileSync(agentsFile, 'utf8')) : {};
// 파일에 없으면 환경변수 BUILD_AGENT_<ALIAS>_HOST, BUILD_AGENT_<ALIAS>_TOKEN (node --env-file 로 넘김)
const envKey = `BUILD_AGENT_${String(alias).toUpperCase()}`;
const fallback = !override && !agents[alias] && existsSync(legacy) ? JSON.parse(readFileSync(legacy, 'utf8')) : {};
const entry = agents[alias] ?? fallback[alias] ?? (process.env[`${envKey}_HOST`] && process.env[`${envKey}_TOKEN`]
  ? { host: process.env[`${envKey}_HOST`], token: process.env[`${envKey}_TOKEN`] } : undefined);
if (!entry || typeof entry !== 'object' || !entry.host || !entry.token) {
  console.error(`[agent-exec] no agent "${alias}" in ${agentsFile} or ${envKey}_HOST/_TOKEN`);
  process.exit(2);
}
const base = `http://${entry.host}:${process.env.BUILD_AGENT_PORT || 8790}`;
const auth = { Authorization: `Bearer ${entry.token}` };

if (mode === 'root') {
  const r = await fetch(`${base}/exec-root`, { headers: auth });
  if (r.status !== 200) process.exit(1);
  process.stdout.write(await r.text());
  process.exit(0);
}

const rel = relative(ROOT, resolve(stage)).replace(/\\/g, '/');
const argv = JSON.parse(readFileSync(argvFile, 'utf8'));
// 스테이지를 묶음 (build* 폴더 제외: 원격이 자기 산출물을 가짐)
const work = mkdtempSync(join(tmpdir(), 'dp-agent-'));
try {
  const tarball = join(work, 'stage.tar.gz');
  if (fresh) {
    const pack = spawnSync('tar', ['-czf', tarball, '--exclude=src/build-*', '--exclude=./src/build-*', '-C', resolve(stage), '.'], { encoding: 'utf8' });
    if (pack.status !== 0) { console.error(`[agent-exec] tar: ${pack.stderr}`); process.exit(1); }
  } else {
    writeFileSync(tarball, '');
  }
  const q = new URLSearchParams({ root: rel, cwd: rel, argv: JSON.stringify(argv), ...(fresh ? { fresh: '1' } : {}) });
  // 에이전트가 다른 작업 중이면 잠시 기다렸다 다시
  let r;
  for (let i = 0; i < 120; i += 1) {
    r = await fetch(`${base}/exec?${q}`, { method: 'POST', headers: auth, body: readFileSync(tarball) });
    if (r.status !== 409) break;
    await new Promise((done) => setTimeout(done, 5000));
  }
  if (r.status !== 200) { console.error(`[agent-exec] ${r.status} ${await r.text()}`); process.exit(1); }
  const result = await r.json();
  if (result.changed) {
    const back = join(work, 'changed.tar.gz');
    writeFileSync(back, Buffer.from(result.changed, 'base64'));
    const unpack = spawnSync('tar', ['-xzf', back, '-C', resolve(stage)], { encoding: 'utf8' });
    if (unpack.status !== 0) { console.error(`[agent-exec] untar: ${unpack.stderr}`); process.exit(1); }
  }
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exit(result.code === null || result.code < 0 ? 1 : result.code);
} finally {
  rmSync(work, { recursive: true, force: true });
}
