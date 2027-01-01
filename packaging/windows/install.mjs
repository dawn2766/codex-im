// One-user graphical installer. There is deliberately no service, logon task or credential access.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

const product = "io.github.dawn2766.codex-im.desktop";
const marker = ".codex-im-owner";
const error = code => Object.assign(new Error("Installation step " + code + " failed."), { installCode: code });
const child = (exe, args, opts = {}) => new Promise((resolve, reject) => {
  const cp = spawn(exe, args, { windowsHide: true, shell: false, stdio: "ignore", ...opts });
  cp.once("error", reject);
  cp.once("exit", status => status === 0 ? resolve() : reject(Error("Child failed.")));
});
const exists = async p => fs.lstat(p).then(() => true, e => e.code === "ENOENT" ? false : Promise.reject(e));
async function cleanupLegacyShortcuts(app) {
  if (process.platform !== "win32") return;
  const script = path.join(app, "plugins/codex-im/desktop/windows/RemoveLegacyShortcuts.vbs");
  if (!(await exists(script))) return;
  const wscript = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "wscript.exe");
  // Shortcut cleanup is best effort. A user-created same-name link or a locked
  // Explorer item must never make an otherwise successful installation fail.
  await child(wscript, [script, app]);
}

function within(base, p) {
  const rel = path.relative(base, p);
  return !!rel && !rel.startsWith(".."+path.sep) && rel !== ".." && !path.isAbsolute(rel);
}
// Normalize ordinary Windows short-name (8.3) and case aliases without following
// junctions or symlinks. Check each segment instead of comparing the original
// spelling with realpath: TEMP and LOCALAPPDATA can themselves use short names.
async function directory(p) {
  const full = path.resolve(p), root = path.parse(full).root;
  let actual = await fs.realpath(root);
  for (const segment of full.slice(root.length).split(path.sep).filter(Boolean)) {
    const next = path.join(actual,segment), st = await fs.lstat(next);
    if (!st.isDirectory() || st.isSymbolicLink()) throw error(6);
    const resolved = await fs.realpath(next);
    if (path.relative(actual,path.dirname(resolved)) !== "") throw error(6);
    actual = resolved;
  }
  return actual;
}
async function checkedFile(base, rel) {
  if (!/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(rel) || rel.split("/").some(p => p === "." || p === ".." || p.endsWith(".") || /^(?:aux|con|nul|prn|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p)))
    throw error(3);
  const p = path.resolve(base, rel), parent = await directory(path.dirname(p));
  const resolved = await fs.realpath(p), st = await fs.lstat(p);
  if (!within(base,p) || !within(base,resolved) || !st.isFile() || st.isSymbolicLink() ||
      path.relative(parent,path.dirname(resolved)) !== "" || path.relative(path.join(parent,path.basename(p)),resolved) !== "") throw error(3);
  return resolved;
}
async function copyVerified(source, stage, manifest) {
  if (manifest.product !== product || !/^\d+\.\d+\.\d+$/.test(manifest.version) || typeof manifest.files !== "object" || !manifest.files) throw error(3);
  const files = Object.entries(manifest.files);
  if (!files.length || files.length > 256) throw error(3);
  let bytes = 0;
  const required = [
    "package.json", "package-lock.json", "Codex-IM-Current.ico",
    "plugins/codex-im/desktop/launch.mjs",
    "plugins/codex-im/desktop/server.mjs",
    "plugins/codex-im/desktop/windows/Launch.vbs",
  ];
  if (!required.every(n => Object.hasOwn(manifest.files,n))) throw error(3);
  for (const [rel, hash] of files) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw error(3);
    const from = await checkedFile(source, rel);
    const to = path.resolve(stage, rel);
    const buf = await fs.readFile(from);
    bytes += buf.length;
    if (!within(stage,to) || bytes > 16 * 1024 * 1024 || createHash("sha256").update(buf).digest("hex") !== hash) throw error(3);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.writeFile(to, buf, { flag:"wx" });
  }
  const pkg = JSON.parse(await fs.readFile(path.join(stage,"package.json"),"utf8"));
  const lock = JSON.parse(await fs.readFile(path.join(stage,"package-lock.json"),"utf8"));
  if (pkg.version !== manifest.version || lock.version !== pkg.version || lock.name !== "codex-im" || pkg.name !== lock.name || lock.lockfileVersion !== 3 || !lock.packages) throw error(3);
  for (const [name,p] of Object.entries(lock.packages)) {
    if (!name) continue;
    const u = new URL(p.resolved);
    if (!name.startsWith("node_modules/") || p.link || u.origin !== "https://registry.npmjs.org" || u.username || u.password || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(p.integrity)) throw error(3);
  }
}
async function fetchDeps(stage) {
  // Direct Node -> npm CLI; no cmd.exe, per-user npmrc tokens, lifecycle scripts or audit calls.
  const npm = path.join(path.dirname(process.execPath),"node_modules","npm","bin","npm-cli.js");
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    !/^(?:NPM_|NODE_OPTIONS$|CODEX_IM_|NODE_AUTH_TOKEN$|OPENAI_|CONTROL_PLANE_|MCP_)/i.test(k)));
  const cfg = await fs.mkdtemp(path.join(os.tmpdir(),"codex-im-npm-"));
  try {
    for (const f of ["user","global"]) await fs.writeFile(path.join(cfg,f),"");
    await child(process.execPath, [npm,"ci","--omit=dev","--ignore-scripts","--no-audit","--no-fund","--no-bin-links",
      "--registry=https://registry.npmjs.org","--replace-registry-host=never","--fetch-retries=1","--fetch-timeout=45000",
      "--userconfig="+path.join(cfg,"user"),"--globalconfig="+path.join(cfg,"global")], {cwd:stage,env});
    for (const key of Object.keys(JSON.parse(await fs.readFile(path.join(stage,"package.json"),"utf8")).dependencies)) {
      const moduleDir = path.join(stage,"node_modules", ...key.split("/"));
      const p = JSON.parse(await fs.readFile(path.join(moduleDir,"package.json"),"utf8"));
      if (p.name !== key) throw error(4);
    }
  } finally {
    // Only generated empty files are removed here.
    await Promise.all(["user","global"].map(n=>fs.unlink(path.join(cfg,n)).catch(()=>{})));
    await fs.rmdir(cfg).catch(()=>{});
  }
}
// All recursive removal is restricted to unique staging/backup trees created/renamed by this invocation inside our marked root.
async function removeGenerated(root,p) {
  if (path.dirname(p) !== root || !/^\.(?:stage|backup)-[a-f0-9-]{36}$/.test(path.basename(p)) || await fs.readFile(path.join(root,marker),"utf8") !== product) throw error(6);
  await directory(root);
  if (await exists(p)) { await directory(p); await fs.rm(p,{recursive:true,force:false,maxRetries:3}); }
}

export async function install({setup,local,fetch=fetchDeps,stop=async app=>{
  await child(process.execPath,[path.join(app,"plugins/codex-im/desktop/launch.mjs"),"--stop"],{cwd:app});
},resume=async app=>{
  await child(process.execPath,[path.join(app,"plugins/codex-im/desktop/launch.mjs"),"--resume-follow"],{cwd:app});
},cleanup=cleanupLegacyShortcuts}) {
  const [major,minor] = process.versions.node.split(".").map(Number);
  if (major<22 || major===22 && minor<16) throw error(2);
  if (!path.isAbsolute(local)) throw error(6);
  let source, manifest;
  try {
    setup = await directory(setup);
    source = await directory(path.resolve(setup,"..","app"));
    manifest = JSON.parse(await fs.readFile(await checkedFile(setup,"manifest.json"),"utf8"));
  } catch { throw error(3); }
  local = await directory(local);
  let parent = path.join(local,"Programs");
  await fs.mkdir(parent,{recursive:true});
  parent = await directory(parent);
  let root = path.join(parent,"Codex IM");
  let fresh = false;
  try { await fs.mkdir(root); fresh = true; }
  catch (e) {if (e.code !== "EEXIST") throw e;}
  root = await directory(root);
  const current = path.join(root,"app");
  if (path.relative(root,source) === "" || within(root,source)) throw error(6);
  if (fresh) await fs.writeFile(path.join(root,marker),product,{flag:"wx"});
  if (!(await exists(path.join(root,marker))) || await fs.readFile(await checkedFile(root,marker),"utf8") !== product) throw error(6);
  const lock = path.join(root,".install-lock");
  const handle = await fs.open(lock,"wx").catch(()=>{throw error(6);});
  const stage = path.join(root,".stage-"+randomUUID()), backup = path.join(root,".backup-"+randomUUID());
  let stopped=false, saved=false, switched=false;
  try {
    await fs.mkdir(stage);
    try { await copyVerified(source,stage,manifest); } catch { throw error(3); }
    try { await fetch(stage); } catch { throw error(4); }
    // Pin the actual Node accepted by the installer; support Unicode installation directories in Windows Script Host.
    await fs.writeFile(path.join(stage,"node-runtime.txt"),Buffer.from("\uFEFF"+process.execPath+"\r\n","utf16le"),{flag:"wx"});
    if (await exists(current)) {
      await directory(current);
      // Only replace a previous installation we created, never an arbitrary same-named directory.
      const oldMarker = path.join(current,marker);
      if (!(await exists(oldMarker)) || await fs.readFile(await checkedFile(current,marker),"utf8") !== product) throw error(6);
      try { await stop(current); stopped=true; } catch { throw error(5); }
      await fs.rename(current,backup); saved=true;
    }
    await fs.writeFile(path.join(stage,marker),product,{flag:"wx"});
    await fs.rename(stage,current); switched=true;
  } catch (cause) {
    if (switched) await fs.rename(current,stage);
    if (saved) await fs.rename(backup,current);
    throw cause;
  } finally {
    // The previous manager suspended its shell listener before the swap.
    // Let the winning installation (including rollback) reattach if selected.
    if (stopped && await exists(path.join(current,"plugins/codex-im/desktop/follow.mjs"))) {
      await resume(current).catch(()=>{});
    }
    try { await removeGenerated(root,stage); } finally { await handle.close(); await fs.unlink(lock); }
  }
  if (saved) await removeGenerated(root,backup).catch(()=>{}); // locked old files do not invalidate the successful upgrade
  await cleanup(current).catch(()=>{});
  return current;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.platform !== "win32" || !process.env.LOCALAPPDATA) throw error(6);
    const args = process.argv.slice(2);
    // Kept as a harmless compatibility flag for scripts written for 0.15.x.
    // Current installers never create desktop or Start menu shortcuts.
    if (args.length && (args.length !== 1 || args[0] !== "--no-shortcuts")) throw error(1);
    await install({
      setup: path.dirname(fileURLToPath(import.meta.url)),
      local: process.env.LOCALAPPDATA,
    });
  } catch (e) {
    process.exitCode=e.installCode || 1; console.error("Codex IM installation failed (code " + process.exitCode + ").");
  }
}
