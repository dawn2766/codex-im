import { readdir, readFile, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
const root = process.cwd();
const read = (p) => readFile(path.join(root, p), "utf8");
async function walk(p) {
  const entries = await readdir(path.join(root, p), { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((e) =>
        e.isDirectory() ? walk(path.join(p, e.name)) : path.join(p, e.name),
      ),
    )
  ).flat();
}
const entries = (
  await Promise.all(
    ["plugins", "docs", "scripts", "test", "packaging"].map(walk),
  )
)
  .flat()
  .concat("README.md", "README.en.md");
let refs = 0,
  js = 0;
for (const f of entries) {
  if (/\.(?:mjs|js)$/.test(f)) {
    const r = spawnSync(process.execPath, ["--check", f], { stdio: "inherit" });
    if (r.status) throw Error("Invalid JS: " + f);
    js++;
  }
  if (f.endsWith(".md"))
    for (const m of (await read(f)).matchAll(/!?\[[^\]]*\]\(([^\s)]+)\)/g)) {
      const p = m[1].split("#")[0];
      if (p && !/^(?:[a-z]+:|\/)/i.test(p)) {
        await access(path.resolve(path.dirname(f), p));
        refs++;
      }
    }
}
const pkg = JSON.parse(await read("package.json")),
  manifest = JSON.parse(
    await read("plugins/ternpost/.codex-plugin/plugin.json"),
  ),
  market = JSON.parse(await read(".agents/plugins/marketplace.json"));
if (
  JSON.stringify(JSON.parse(await read("package-lock.json"))) !==
    JSON.stringify(
      JSON.parse(await read("plugins/ternpost/runtime-lock.json")),
    ) ||
  pkg.version !== manifest.version ||
  market.plugins[0].name !== manifest.name
)
  throw Error("Inconsistent manifests");
for (const p of [
  manifest.skills,
  manifest.onboardingSkill,
  manifest.mcpServers,
  manifest.interface.logo,
  manifest.interface.composerIcon,
  ...manifest.interface.screenshots,
])
  await access(path.join(root, "plugins/ternpost", p));
console.log(
  "OK: " +
    js +
    " JavaScript files parsed, " +
    refs +
    " relative documentation links exist, distribution manifests agree.",
);
