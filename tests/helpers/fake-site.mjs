// Fake Next site for the update tests: REAL processes, a real port, real signals; only "next" is a small imitation.
//  - bin/next            : HTTP server that reads the version from package.json AT STARTUP (like a real server keeping its files in memory);
//  - npm-cli.js          : `npm exec next …` wrapper that launches `sh -c next …` (the three-process tree of the incident);
//  - supervisor.cjs      : plays systemd (`Restart=always`, adjustable delay) or pm2 (delay 0); a negative delay never restarts.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const NEXT = `
const http = require("node:http"), fs = require("node:fs"), crypto = require("node:crypto");
const port = Number(process.argv[process.argv.indexOf("-p") + 1]);
const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
const hash = crypto.createHash("sha256").update("curiosa:" + version).digest("hex").slice(0, 16);
const server = http.createServer((req, res) => {
  if (req.url === "/api/health") { res.writeHead(200, { "x-curiosa-version": hash }); return res.end("ok"); }
  if (process.env.FAKE_HOME_500 === "1") { res.writeHead(500); return res.end("Internal Server Error"); }
  res.writeHead(200); res.end("home " + version);
});
server.on("error", (e) => { console.error(e.code); process.exit(1); });
setTimeout(() => server.listen(port, "127.0.0.1"), Number(process.env.FAKE_START_MS || 0));
let stopping = false;
process.on("SIGTERM", () => {
  if (stopping) return; stopping = true;
  setTimeout(() => { server.close(); server.closeAllConnections?.(); setTimeout(() => process.exit(0), Number(process.env.FAKE_STOP_MS || 0)); }, Number(process.env.FAKE_IGNORE_TERM_MS || 0));
});
setInterval(() => {}, 1000);
`;
const NPM = `
const { spawn } = require("node:child_process");
const port = process.argv[process.argv.indexOf("-p") + 1];
const unit = process.argv.find((a) => a.startsWith("--unit=")) || "";
const child = spawn("sh", ["-c", "node bin/next start -p " + port + " " + unit + "; exit $?"], { stdio: "inherit" });
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => child.kill(s));
child.on("exit", (code) => process.exit(code ?? 0));
`;
const SUPERVISOR = `
const { spawn } = require("node:child_process");
const [delay, cwd, cmd, ...args] = process.argv.slice(2);
let child, stopping = false;
const start = () => {
  child = spawn(cmd, args, { cwd, stdio: "ignore" });
  child.on("exit", () => { if (stopping) return; if (Number(delay) < 0) process.exit(0); setTimeout(start, Number(delay)); });
};
process.on("SIGTERM", () => { stopping = true; child?.kill("SIGTERM"); setTimeout(() => process.exit(0), 300); });
start();
`;

export const hashVersion = (v) => crypto.createHash("sha256").update(`curiosa:${v}`).digest("hex").slice(0, 16);

export function installFakeSite(appDir) {
  fs.mkdirSync(path.join(appDir, "bin"), { recursive: true });
  fs.writeFileSync(path.join(appDir, "bin", "next"), NEXT);
  fs.writeFileSync(path.join(appDir, "npm-cli.js"), NPM);
}
const supervisorFile = (dir) => { const f = path.join(dir, "supervisor.cjs"); if (!fs.existsSync(f)) fs.writeFileSync(f, SUPERVISOR); return f; };

/** Lowest port of the kernel's ephemeral range: what `listen(0)` / `bind(0)` hand out, in this process and in every other test file. */
export function ephemeralLow() {
  try { const low = Number(fs.readFileSync("/proc/sys/net/ipv4/ip_local_port_range", "utf8").trim().split(/\s+/)[0]); if (low > 0) return low; } catch { /* not Linux */ }
  return 32768;
}
const canListen = (port) => new Promise((resolve) => {
  const s = net.createServer();
  s.once("error", () => resolve(false));
  s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
});
/**
 * A free port for a fake site, taken BELOW the ephemeral range. These tests stop the site on purpose, so its port is free for a moment
 * while the supervisor restarts it. Test files run in parallel, and the others get their ports from `listen(0)` (the ephemeral range):
 * with an ephemeral port here, another test could receive the very same number and bind it in that window. That happened in CI: the
 * installer test's site took the released port and `stopSite` rightly reported "held by another site". Outside that range, no `listen(0)`
 * of the suite can ever return a fake site's port.
 */
export async function freePort() {
  const hi = ephemeralLow(), lo = Math.max(1024, hi - 12_000);
  if (hi - lo >= 1000) {
    for (let i = 0; i < 200; i++) { const port = lo + crypto.randomInt(hi - lo); if (await canListen(port)) return port; }
  }
  return new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
}

/** Starts the site under a supervisor. tree: "direct" (one process), "sh" (sh -c + server), "npx" (npm exec + sh + server). */
export function startSupervised({ rootDir, appDir, port, delay = 1000, tree = "npx", env = {}, unit = "" }) {
  const mark = unit ? [`--unit=${unit}`] : [];
  const cmd = tree === "direct" ? ["node", "bin/next", "start", "-p", String(port), ...mark]
    : tree === "sh" ? ["sh", "-c", `node bin/next start -p ${port} ${mark.join(" ")}; exit $?`]
    : ["node", "npm-cli.js", "exec", "next", "start", "-p", String(port), ...mark];
  // The supervisor is started by an intermediate process that exits at once: it is NOT a descendant of the test (as a real systemd is not a
  // descendant of the update task); otherwise the test itself would be protected by the rule "never touch what the tool launched".
  const launcher = `const { spawn } = require("node:child_process"); const c = spawn(process.execPath, JSON.parse(process.env.FAKE_SUP), { cwd: ${JSON.stringify(rootDir)}, stdio: "ignore", detached: true }); console.log(c.pid); c.unref();`;
  const out = execFileSync(process.execPath, ["-e", launcher], { env: { ...process.env, ...env, FAKE_SUP: JSON.stringify([supervisorFile(rootDir), String(delay), appDir, ...cmd]) }, encoding: "utf8" });
  const pid = Number(out.trim());
  return { pid, stop: () => { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } } };
}

export async function health(port, timeoutMs = 2000) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, version: res.headers.get("x-curiosa-version") };
  } catch { return null; }
}
export async function until(fn, ms = 40_000, step = 100) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, step)); }
  return null;
}

/** Kills EVERYTHING the test started: the processes whose working directory is under `rootDir` (the test's temporary directory, nothing else). */
export function killAllUnder(rootDir, procs) {
  const real = fs.realpathSync(rootDir);
  for (const p of procs) if (p.cwd && (p.cwd === real || p.cwd.startsWith(real + path.sep)) && p.pid !== process.pid) { try { process.kill(p.pid, "SIGKILL"); } catch { /* gone */ } }
}
