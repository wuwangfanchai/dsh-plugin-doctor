import { spawn } from "node:child_process";
import path from "node:path";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import { compare } from "./peers.js";
import { create } from "tar";
const json = async (f) => JSON.parse(await readFile(f, "utf8"));
export async function archive(root, files, output) {
  if (!files.includes("package.json"))
    throw Error("Missing manifest in archive");
  await create(
    {
      cwd: root,
      file: output,
      gzip: true,
      portable: true,
      prefix: "package",
      noDirRecurse: true,
    },
    files,
  );
}
function run(bin, args, cwd, env) {
  return new Promise((ok, fail) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    let log = "",
      timeout = false;
    const timer = setTimeout(() => {
      timeout = true;
      if (process.platform === "win32")
        spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
        }).on("error", () => child.kill());
      else
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill();
        }
    }, 180000);
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (buf) => {
        log = (log + buf.toString()).slice(-80000);
      });
    child.on("error", (e) => {
      clearTimeout(timer);
      fail(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timeout || code !== 0)
        fail(
          Error(
            timeout
              ? "180s timeout"
              : log.slice(-1200) || "Host exited " + code,
          ),
        );
      else ok(log);
    });
  });
}
const probe =
  "export const inject=['tools'];export function apply(ctx){setTimeout(()=>{try{console.log('PD_RESULT='+JSON.stringify(ctx.tools.getAll().map(t=>t.name)));process.exit(0)}catch(e){console.error(e);process.exit(4)}},1800)}";
export async function smoke(host, pkg, tgz, expected) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dsh-doctor-"));
  const result = {
    host: path.basename(host),
    status: "fail",
    stage: "host",
    versions: {},
    peers: [],
    added: [],
    missing: [],
    stages: [],
  };
  try {
    const modules = path.join(host, "node_modules");
    const base = path.join(modules, "@deepseek-ai/dsh");
    const manifest = await json(path.join(base, "package.json"));
    if (manifest.name !== "@deepseek-ai/dsh") throw Error("Not a DSH host");
    result.host = manifest.version;
    for (const name of Object.keys(pkg.peerDependencies ?? {})) {
      if (!/^@deepseek-ai\/[a-z0-9_.-]+$/i.test(name)) continue;
      try {
        result.versions[name] = (
          await json(path.join(modules, name, "package.json"))
        ).version;
      } catch {}
    }
    result.peers = compare(pkg, result.versions);
    const env = {
      DSH_HOME: path.join(dir, "home"),
      CI: "1",
      NO_COLOR: "1",
      npm_config_ignore_scripts: "true",
    };
    for (const [k, v] of Object.entries(process.env))
      if (
        /^(path|pathext|systemroot|comspec|windir|temp|tmp|home|userprofile|appdata|localappdata|programfiles|programfiles\(x86\)|pnpm_home|lang|shell)$/i.test(
          k,
        )
      )
        env[k] = v;
    const bin = path.join(base, "lib/bin.js");
    const call = async (stage, ...args) => {
      result.stage = stage;
      const installEnv = { ...env };
      if (stage === "install")
        for (const [key, value] of Object.entries(process.env))
          if (
            /^(https?_proxy|no_proxy|node_extra_ca_certs|ssl_cert_file)$/i.test(
              key,
            )
          )
            installEnv[key] = value;
      const log = await run(bin, args, dir, installEnv);
      result.stages.push(stage);
      return log;
    };
    const patch = path.join(dir, "probe.yml");
    await writeFile(path.join(dir, "probe.mjs"), probe);
    await writeFile(
      patch,
      "- id: headless-runner\n  disabled: true\n- insert:\n    - id: pd-probe\n      name: ./probe.mjs\n",
    );
    const tools = async (stage) => {
      const log = await call(stage, "headless", "--patch", patch, "probe");
      const m = log.match(/PD_RESULT=(\[.*\])/);
      if (!m) throw Error("Registry probe did not run");
      return JSON.parse(m[1]);
    };
    await call("init", "headless", "--dump-config");
    const before = await tools("baseline");
    await call("install", "plugin", "--profile", "headless", "add", tgz);
    const config = await call("compose", "headless", "--dump-config");
    if (!config.includes("# == " + pkg.name))
      throw Error("Bundle not in composed profile");
    const after = await tools("load");
    result.stage = "register";
    result.added = after.filter((t) => !before.includes(t));
    result.missing = expected.filter((t) => !result.added.includes(t));
    if (!expected.length)
      throw Error("No tool names known. Supply --expect tool_name");
    if (result.missing.length)
      throw Error(
        "Expected tools not registered: " + result.missing.join(", "),
      );
    result.stages.push("register");
    result.status = result.peers.length ? "incompatible" : "pass";
    result.stage = "complete";
  } catch (e) {
    result.error = e.message
      .replaceAll(dir, "<temp>")
      .replaceAll(os.homedir(), "<home>");
    if (result.peers.length && /incompatible with dsh/.test(result.error))
      result.status = "incompatible";
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {
      result.cleanup = "failed";
    });
  }
  return result;
}
