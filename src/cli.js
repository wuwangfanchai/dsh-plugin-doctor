#!/usr/bin/env node
import { parseArgs } from "node:util";
import path from "node:path";
import os from "node:os";
import { mkdtemp, rm, realpath, writeFile } from "node:fs/promises";
import pack from "npm-packlist";
import { reader } from "./io.js";
import { audit } from "./audit.js";
import { list } from "tar";
import { archive, smoke } from "./runtime.js";

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      archive: { type: "string" },
      host: { type: "string", multiple: true },
      expect: { type: "string", multiple: true },
      trusted: { type: "boolean" },
      json: { type: "boolean" },
      out: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (v.help) {
    console.log(
      "dsh-plugin-doctor [directory] [--archive package.tgz] [--json] [--out result.json] [--trusted --host npm-project [--host npm-project] --expect tool_name]",
    );
    return;
  }
  if (positionals.length > 1) throw Error("Only one project at a time");
  if (v.host && !v.trusted)
    throw Error(
      "Only use --trusted with trusted local code and host dependencies",
    );
  const root = await realpath(positionals[0] ?? "."),
    io = reader(root);
  let pkg, files, error;
  try {
    pkg = JSON.parse(await io.read("package.json"));
    files = await pack({
      path: root,
      package: pkg,
      isProjectRoot: true,
      edgesOut: new Map(),
    });
  } catch (e) {
    error = e.message;
  }
  if (v.archive) {
    const entries = [];
    const chunks = [];
    let invalid = false;
    await list({
      file: path.resolve(v.archive),
      strict: true,
      onentry(entry) {
        if (
          !entry.path.startsWith("package/") ||
          entry.path.split("/").includes("..") ||
          !["File", "Directory"].includes(entry.type)
        )
          invalid = true;
        if (entry.type === "File") entries.push(entry.path.slice(8));
        if (entry.path === "package/package.json") {
          if (entry.size > 1048576) {
            invalid = true;
            return;
          }
          entry.on("data", (chunk) => {
            chunks.push(chunk);
          });
        }
      },
    });
    if (invalid || new Set(entries).size !== entries.length)
      throw Error("Invalid archive entries");
    const actual = JSON.parse(Buffer.concat(chunks).toString());
    for (const key of [
      "name",
      "version",
      "main",
      "exports",
      "bin",
      "dsh",
      "peerDependencies",
    ])
      if (JSON.stringify(pkg[key]) !== JSON.stringify(actual[key]))
        throw Error("Archive manifest differs: " + key);
    files = entries;
  }
  const checks = await audit(io, files ? new Set(files) : undefined);
  if (error) {
    checks.issues.push({
      id: "PUB002",
      severity: "error",
      file: "package.json",
      message: error,
      suggestion: "修复发布清单",
    });
    checks.status = "fail";
  }
  const report = {
    project: pkg?.name,
    artifact: v.archive ? path.basename(v.archive) : "packlist",
    node: process.version,
    checks,
    matrix: [],
  };
  if (v.host) {
    if (checks.status === "fail")
      report.skipped = "Static errors prevent installation";
    else {
      const dir = await mkdtemp(path.join(os.tmpdir(), "pd-archive-"));
      try {
        const tgz = v.archive
          ? path.resolve(v.archive)
          : path.join(dir, "bundle.tgz");
        if (!v.archive) await archive(root, files, tgz);
        for (const h of v.host) {
          const result = await smoke(
            path.resolve(h),
            pkg,
            tgz,
            v.expect ?? checks.tools,
          );
          report.matrix.push(result);
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  }
  report.status =
    checks.status === "fail" || report.matrix.some((r) => r.status !== "pass")
      ? "fail"
      : checks.status;
  const json = JSON.stringify(report, null, 2);
  if (v.out) await writeFile(v.out, json, { flag: "wx" });
  if (v.json) console.log(json);
  else {
    console.log(
      "Plugin Doctor | " + (report.project ?? root) + " | " + report.status,
    );
    console.log(
      "Static: " +
        checks.status +
        " | Packaging: " +
        checks.packageList +
        " | Tools: " +
        checks.tools.join(", "),
    );
    for (const i of checks.issues)
      console.log(
        i.severity,
        i.id,
        i.file + (i.line ? ":" + i.line : ""),
        i.message,
        "→",
        i.suggestion,
      );
    if (report.skipped) console.log(report.skipped);
    for (const r of report.matrix)
      console.log(
        r.host,
        r.status,
        r.stage,
        r.added.join(","),
        r.error ?? "",
        ...r.peers.map((p) => p.name + " " + p.expected + " vs " + p.actual),
      );
  }
  process.exitCode = report.status === "fail" ? 1 : 0;
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 2;
});
