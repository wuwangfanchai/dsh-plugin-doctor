import semver from "semver";

/** Compare declared DSH peers with versions resolved for one host. */
export function compare(pkg, versions) {
  const problems = [];
  for (const [key, range] of Object.entries(pkg.peerDependencies ?? {})) {
    if (!key.startsWith("@deepseek-ai/")) continue;
    const v = versions[key];
    if (!v && pkg.peerDependenciesMeta?.[key]?.optional) continue;
    if (!v || typeof range !== "string" || !semver.satisfies(v, range))
      problems.push({
        id: "DEP003",
        name: key,
        expected: range,
        actual: v ?? null,
      });
  }
  return problems;
}
