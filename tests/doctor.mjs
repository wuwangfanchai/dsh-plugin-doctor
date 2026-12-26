import { apply as native } from "@deepseek-ai/dsh-tool-registry-native";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Context } from "@deepseek-ai/cordis";
import Local from "@deepseek-ai/dsh-fs-local";
import { ToolsService } from "@deepseek-ai/dsh-tools";
import { apply } from "../src/index.js";
import { audit, compare } from "../src/audit.js";
import { reader } from "../src/io.js";
import { archive } from "../src/runtime.js";
const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
function run(...args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
}
function tmp(t) {
  const d = mkdtempSync(join(tmpdir(), "pd-test-"));
  t.after(() => rmSync(d, { force: true, recursive: true }));
  return d;
}
function project(
  t,
  override = {},
  patch = "- insert:\n    - id: hello\n      name: sample",
) {
  const d = tmp(t);
  const p = {
    name: "sample",
    version: "1.0.0",
    type: "module",
    main: "index.js",
    dsh: { bundle: { patch: "patch.yml" } },
    ...override,
  };
  writeFileSync(join(d, "package.json"), JSON.stringify(p));
  writeFileSync(join(d, "patch.yml"), patch);
  writeFileSync(
    join(d, "index.js"),
    "export const inject=['tools'];export function apply(ctx){ctx.tools.register(defineTool({name:'hello'}))}",
  );
  return d;
}
const ids = (r) => r.issues.map((i) => i.id);
test("valid manifest and AST tool detection", async (t) => {
  const r = await audit(reader(project(t)));
  assert.equal(r.status, "pass");
  assert.deepEqual(r.tools, ["hello"]);
});
test("invalid manifest", async (t) =>
  assert.deepEqual(ids(await audit(reader(tmp(t)))), ["MAN001"]));
test("missing bundle and entry", async (t) => {
  const r = await audit(reader(project(t, { dsh: {}, main: "missing.js" })));
  assert.ok(ids(r).includes("BUILD001"));
  assert.ok(ids(r).includes("MAN004"));
});
test("malformed YAML", async (t) =>
  assert.ok(
    ids(await audit(reader(project(t, {}, "[")))).includes("PATCH002"),
  ));
test("reject traversal", async (t) => {
  const io = reader(project(t));
  await assert.rejects(io.read("../package.json"));
  await assert.rejects(io.resolve("C:/temp"));
});
test("reject symlink", async (t) => {
  const d = project(t);
  symlinkSync(
    d,
    join(d, "alias"),
    process.platform === "win32" ? "junction" : "dir",
  );
  assert.equal(await reader(d).resolve("alias", "directory"), undefined);
});
test("packlist, dependencies, patch duplicate, build and inject issues", () => {
  const r = run("fixtures/broken", "--json");
  assert.equal(r.status, 1);
  const checks = JSON.parse(r.stdout).checks;
  for (const code of [
    "MAN003",
    "PATCH005",
    "BUILD001",
    "PUB001",
    "DEP001",
    "SRC002",
  ])
    assert.ok(ids(checks).includes(code), code);
  assert.equal(checks.issues.find((i) => i.id === "SRC002").line, 2);
});
test("peer ranges and optional peers", () => {
  const p = {
    peerDependencies: {
      "@deepseek-ai/dsh-tools": "0.3.0-rc.4",
      "@deepseek-ai/demo": "*",
    },
    peerDependenciesMeta: { "@deepseek-ai/demo": { optional: true } },
  };
  assert.equal(
    compare(p, { "@deepseek-ai/dsh-tools": "0.3.0-rc.3" }).length,
    1,
  );
  assert.equal(
    compare(p, { "@deepseek-ai/dsh-tools": "0.3.0-rc.4" }).length,
    0,
  );
});
test("runtime requires opt in", () =>
  assert.equal(run(".", "--host", "x").status, 2));
test("missing patch in real tarball", async (t) => {
  const d = project(t),
    f = join(d, "sample.tgz");
  await archive(d, ["package.json", "index.js"], f);
  const r = run(d, "--archive", f, "--json");
  assert.ok(ids(JSON.parse(r.stdout).checks).includes("PUB001"));
});
test("host failure is not silently skipped", (t) => {
  const r = run(project(t), "--trusted", "--host", tmp(t), "--json");
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).matrix[0].stage, "host");
});
test("DSH registry, local backend, scope, remote and cancellation guards", async (t) => {
  const d = project(t);
  const ctx = new Context();
  ctx.provide("systemPrompt", { tools() {} });
  const tools = new ToolsService(ctx);
  native({ tools });
  const fs = new Local(ctx, { cwd: process.cwd(), diffBasisMaxBytes: 1024 });
  apply({ tools, fs, workingDirectory: { ensure: async () => d } });
  const tool = tools.get("plugin_doctor"),
    exec = { agent: {}, signal: new AbortController().signal };
  const value = await tool.execute({}, exec);
  assert.equal(JSON.parse(value).status, "pass");
  assert.equal(tool.output.render({}, value)[0].text, value);
  await assert.rejects(tool.execute({ path: ".." }, exec));
  await assert.rejects(tool.execute({}, { ...exec, host: {} }));
  await assert.rejects(
    tool.execute({}, { ...exec, signal: AbortSignal.abort() }),
  );
});
test("runtime relative import excluded from release", async (t) => {
  const d = project(t);
  writeFileSync(join(d, "index.js"), "import './missing.js'");
  const r = await audit(
    reader(d),
    new Set(["index.js", "package.json", "patch.yml"]),
  );
  assert.ok(ids(r).includes("PUB003"));
});

import { readFile } from "node:fs/promises";
test("published agent card matches registered tool and argument defaults", async () => {
  const card = JSON.parse(
    await readFile(new URL("../tool.json", import.meta.url), "utf8"),
  );
  let tool;
  apply({
    tools: {
      register(value) {
        tool = value;
      },
    },
  });
  assert.equal(tool.name, card.name);
  assert.equal(tool.description, card.description);
  assert.deepEqual(
    Object.keys(tool.parameters.properties),
    Object.keys(card.inputSchema.properties),
  );
  assert.equal(tool.parameters.properties.path.type, "string");
  assert.equal(card.inputSchema.properties.path.default, ".");
  assert.equal(card.readOnly, true);
});
