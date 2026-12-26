import path from "node:path";
import { lstat, readFile } from "node:fs/promises";
export function reader(root, service, signal) {
  const type = async (f) => {
    signal?.throwIfAborted();
    if (service) return (await service.lstat(f, {}, signal))?.type;
    const stat = await lstat(f).catch((e) => {
      if (e.code !== "ENOENT" && e.code !== "ENOTDIR") throw e;
    });
    return !stat
      ? undefined
      : stat.isFile()
        ? "file"
        : stat.isDirectory()
          ? "directory"
          : "blocked";
  };
  async function resolve(rel, kind = "file") {
    if (
      typeof rel !== "string" ||
      path.isAbsolute(rel) ||
      /[:\\\x00-\x1f]/.test(rel)
    )
      throw Error("Unsafe path");
    const parts = rel.split("/").filter((s) => s && s !== ".");
    let f = root;
    for (const [i, key] of parts.entries()) {
      if (key === ".." || /[. ]$/.test(key)) throw Error("Unsafe path");
      f = path.join(f, key);
      if ((await type(f)) !== (i === parts.length - 1 ? kind : "directory"))
        return;
    }
    return parts.length || kind === "directory" ? f : undefined;
  }
  return {
    resolve,
    exists: async (rel) => !!(await resolve(rel)),
    async read(rel) {
      const f = await resolve(rel);
      if (!f) throw Error("Missing or blocked file");
      const max = 2 ** 20;
      let buf;
      if (service) {
        const base = await service.resolve(root, { signal }),
          target = await service.resolve(f, { signal });
        if (!service.contains(base, target)) throw Error("Outside project");
        buf = await service.readByteRange(
          target,
          { offset: 0, length: max + 1 },
          signal,
        );
      } else {
        if ((await lstat(f)).size > max) throw Error("File too large");
        buf = await readFile(f);
      }
      if (buf.length > max) throw Error("File too large");
      return new TextDecoder("utf8", { fatal: true }).decode(buf);
    },
  };
}
