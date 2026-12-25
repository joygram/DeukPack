import { spawnSync } from "node:child_process";

const alias = process.env.DBUILDER_WORKER;
if (!alias) throw Error("Run dbuilder run verify ALIAS");
const probe = spawnSync(process.execPath, ["scripts/compile-gate/agent-exec.mjs", "root", alias], { stdio: ["ignore", "ignore", "inherit"] });
if (probe.status !== 0) throw Error("Remote compile worker unavailable");
const run = spawnSync(process.execPath, ["scripts/verify.js", "verify"], {
	stdio: "inherit", env: { ...process.env, DEUKPACK_LINUX_AGENT: alias }
});
process.exitCode = run.status ?? 1;
