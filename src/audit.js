import path from "node:path";
import { parseDocument } from "yaml";
import semver from "semver";
import ts from "typescript";

import { sourceChecks } from "./source.js";
export { compare } from "./peers.js";
export { sourceChecks } from "./source.js";

export async function audit(io, packed) {
  const issues = [],
    tools = new Set(),
    required = new Set(),
    seen = new Set();
  const add = (id, file, message, suggestion, severity = "error", line) =>
    issues.push({ id, severity, file, line, message, suggestion });
  const report = () => ({
    status: issues.some((i) => i.severity === "error")
      ? "fail"
      : issues.length
        ? "warn"
        : "pass",
    tools: [...tools],
    issues,
    required: [...required],
    packageList: packed ? "checked" : "not_checked",
  });
  const file = async (s, rule) => {
    if (
      typeof s !== "string" ||
      !s ||
      /[:\\\0]/.test(s) ||
      s.startsWith("/") ||
      s.split("/").includes("..")
    ) {
      add(
        rule,
        "package.json",
        "无效的项目内路径 " + String(s),
        "使用包内相对路径",
      );
      return;
    }
    const f = path.posix.normalize(s);
    if (/[. ]$/.test(f)) {
      add(rule, "package.json", "非法文件名", "请指定文件");
      return;
    }
    required.add(f);
    if (!(await io.exists(f))) {
      add(rule, f, "文件不存在或不是普通文件", "检查路径和构建产物");
      return;
    }
    if (packed && !packed.has(f))
      add("PUB001", f, "文件未进入发布清单", "检查 files 和 .npmignore");
    return f;
  };
  let p;
  try {
    p = JSON.parse(await io.read("package.json"));
    if (!p || typeof p !== "object" || Array.isArray(p)) throw Error();
  } catch {
    add(
      "MAN001",
      "package.json",
      "清单缺失或 JSON 无效",
      "提供有效的 package.json",
    );
    return report();
  }
  if (
    typeof p.name !== "string" ||
    !/^(@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(p.name)
  )
    add("MAN002", "package.json", "包名无效", "使用小写 npm 包名");
  if (!semver.valid(p.version))
    add("MAN003", "package.json", "版本号无效", "使用语义化版本号");
  function entry(e) {
    return typeof e === "string"
      ? e
      : e && typeof e === "object"
        ? entry(e["."] ?? e.import ?? e.default ?? e.node ?? e.require)
        : undefined;
  }
  const main = entry(p.exports) ?? p.main ?? "index.js";
  await file(main, "BUILD001");
  if (
    typeof main === "string" &&
    main.endsWith(".js") &&
    p.type !== "module" &&
    !main.includes("..") &&
    !main.startsWith("/") &&
    !/[:\\]/.test(main) &&
    (await io.exists(main))
  ) {
    try {
      if (/^\s*(import |export )/m.test(await io.read(main)))
        add(
          "BUILD003",
          main,
          "检测到 ESM 语法",
          "检查 type: module",
          "warning",
        );
    } catch {}
  }
  if (
    packed &&
    typeof main === "string" &&
    packed.has(path.posix.normalize(main)) &&
    !main.includes("..") &&
    !/[:\\]/.test(main) &&
    !main.startsWith("/")
  ) {
    const visited = new Set();
    async function imports(f) {
      if (visited.has(f) || visited.size >= 100 || !/[.][cm]?js$/.test(f))
        return;
      visited.add(f);
      let source;
      try {
        source = await io.read(f);
      } catch {
        return;
      }
      for (const m of ts.preProcessFile(source, true, true).importedFiles) {
        if (!m.fileName.startsWith(".")) continue;
        const ref = path.posix.join(path.posix.dirname(f), m.fileName);
        if (!/\.(?:[cm]?js|json)$/.test(ref)) continue;
        if (!packed.has(ref))
          add(
            "PUB003",
            f,
            "发布包缺少相对导入 " + ref,
            "将运行时依赖加入 files",
          );
        else await imports(ref);
      }
    }
    await imports(path.posix.normalize(main));
  }
  for (const bin of typeof p.bin === "string"
    ? [p.bin]
    : Object.values(p.bin ?? {}))
    await file(bin, "BUILD002");
  for (const [key, range] of Object.entries(p.peerDependencies ?? {})) {
    if (typeof range !== "string" || !semver.validRange(range))
      add("DEP001", "package.json", "无效 peer 范围 " + key, "检查 semver");
    if (key.startsWith("@deepseek-ai/") && !p.devDependencies?.[key])
      add(
        "DEP002",
        "package.json",
        "缺少开发依赖 " + key,
        "检查独立开发环境",
        "warning",
      );
  }
  for (const key of Object.keys(p.dependencies ?? {}))
    if (["@deepseek-ai/dsh-tools", "@deepseek-ai/cordis"].includes(key))
      add(
        "DEP004",
        "package.json",
        "宿主共享包作为普通依赖 " + key,
        "考虑 peerDependencies",
        "warning",
      );
  if (p.engines?.node && !semver.satisfies(process.version, p.engines.node))
    add("DEP005", "package.json", "当前 Node 不符合 engines", "切换 Node 版本");
  const patch = p.dsh?.bundle?.patch;
  if (!patch || (Array.isArray(patch) && !patch.length))
    add(
      "MAN004",
      "package.json",
      "缺少 dsh.bundle.patch",
      "声明一个 patch 文件或文件列表",
    );
  let self = false;
  for (const name of !patch ? [] : Array.isArray(patch) ? patch : [patch]) {
    const f = await file(name, "PATCH001");
    if (!f) continue;
    try {
      const doc = parseDocument(await io.read(f));
      if (doc.errors.length) throw doc.errors[0];
      const rows = doc.toJS({ maxAliasCount: 25 });
      if (!Array.isArray(rows)) throw Error("patch 须为数组");
      for (const op of rows) {
        if (op?.id && !op.insert) continue;
        if (!Array.isArray(op?.insert)) {
          add(
            "PATCH003",
            f,
            "无法验证此操作",
            "核对宿主 patch 格式",
            "warning",
          );
          continue;
        }
        for (const row of op.insert) {
          if (!row?.id || typeof row.name !== "string") {
            add("PATCH004", f, "缺少 id 或 name", "补全注册行");
            continue;
          }
          if (seen.has(row.id))
            add("PATCH005", f, "重复插入 " + row.id, "为每行使用唯一 id");
          seen.add(row.id);
          if (row.name === p.name || row.name.startsWith(p.name + "/"))
            self = true;
          if (row.name.startsWith("./"))
            await file(
              path.posix.join(path.posix.dirname(f), row.name),
              "PATCH007",
            );
        }
      }
    } catch (e) {
      add(
        "PATCH002",
        f,
        String(e.message).slice(0, 240),
        "检查 YAML 结构与缩进",
        "error",
        e.linePos?.[0]?.line,
      );
    }
  }
  if (patch && !self)
    add(
      "PATCH006",
      "package.json",
      "未找到本包名的插入行",
      "确认是纯配置包或核对 name",
      "warning",
    );
  let found = false;
  for (const f of [
    ...new Set(["src/index.ts", "src/index.js", "src/index.mjs", main]),
  ]) {
    if (
      typeof f !== "string" ||
      (!required.has(f) && !f.startsWith("src/index.")) ||
      f.includes("..") ||
      /[:\\]/.test(f) ||
      f.startsWith("/")
    )
      continue;
    if (await io.exists(f)) {
      found = true;
      try {
        sourceChecks(await io.read(f), f, add, tools);
      } catch {
        add("SRC003", f, "无法解析源文件", "检查大小及编码", "warning");
      }
      break;
    }
  }
  if (!found)
    add(
      "SRC003",
      "package.json",
      "未找到可分析的入口",
      "检查源文件",
      "warning",
    );
  return report();
}
