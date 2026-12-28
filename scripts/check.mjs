import { readdir, readFile, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
    if (r.error) throw r.error;
    if (r.status !== 0) throw Error("Invalid JS: " + f);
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
  lock = JSON.parse(await read("package-lock.json")),
  manifest = JSON.parse(
    await read("plugins/codex-im/.codex-plugin/plugin.json"),
  ),
  market = JSON.parse(await read(".agents/plugins/marketplace.json")),
  pluginRoot = "plugins/" + pkg.name,
  mcp = JSON.parse(await read(path.join(pluginRoot, manifest.mcpServers)));
if (
  JSON.stringify(lock) !==
    JSON.stringify(
      JSON.parse(await read("plugins/codex-im/runtime-lock.json")),
    ) ||
  pkg.version !== manifest.version ||
  pkg.version !== lock.version ||
  pkg.version !== lock.packages[""].version ||
  JSON.stringify(pkg.dependencies) !== JSON.stringify(lock.packages[""].dependencies) ||
  pkg.name !== "codex-im" ||
  manifest.name !== pkg.name ||
  market.name !== pkg.name + "-labs" ||
  market.interface.displayName !== manifest.interface.displayName ||
  market.plugins[0].source.path !== "./" + pluginRoot ||
  market.plugins[0].name !== manifest.name ||
  Object.keys(mcp.mcpServers).join() !== pkg.name
)
  throw Error("Inconsistent manifests");
const { logo, logoDark, composerIcon } = manifest.interface;
for (const [module, info] of Object.entries(lock.packages)) {
  if (!module) continue;
  if (
    !info.resolved?.startsWith("https://registry.npmjs.org/") ||
    !info.integrity?.startsWith("sha512-") ||
    info.hasInstallScript
  )
    throw Error("Invalid runtime dependency: " + module);
}
const fingerprint = createHash("sha256")
  .update(await readFile(path.join(root, pluginRoot, logo)))
  .digest("hex")
  .slice(0, 8);
const icon = `codex-im-${fingerprint}.png`;
if (
  logo !== "./assets/" + icon ||
  logoDark !== logo ||
  composerIcon !== logo ||
  !(await read(pluginRoot + "/desktop/ui/index.html")).includes(
    `href="/${icon}"`,
  )
)
  throw Error("Update all icon references to " + icon);
for (const p of [
  manifest.skills,
  manifest.onboardingSkill,
  manifest.mcpServers,
  logo,
  "./assets/codex-im.svg",
  "./skills/codex-im/agents/openai.yaml",
  "./skills/setup/agents/openai.yaml",
  ...manifest.interface.screenshots,
])
  await access(path.join(root, pluginRoot, p));
console.log(
  "OK: " +
    js +
    " JavaScript files parsed, " +
    refs +
    " relative documentation links exist, distribution manifests agree.",
);
