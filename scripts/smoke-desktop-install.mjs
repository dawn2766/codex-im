// Windows-only maintainer smoke: pass the desktop ZIP. npm, WSH, filesystem and launcher
// are real, but every directory, shortcut and Codex IM profile is a new temporary one.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, rm, lstat, readFile, writeFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const exec = promisify(execFile);
if (process.platform !== "win32" || !process.argv[2]) throw Error("Usage on Windows: node scripts/smoke-desktop-install.mjs path/to/desktop.zip");
const zip=await realpath(process.argv[2]);
const temp=await mkdtemp(path.join(os.tmpdir(),"codex-im-desktop-verify-"));
const local=path.join(temp,"local"), extracted=path.join(temp,"release"), setup=path.join(extracted,"setup");
const menu=path.join(temp,"menu"), desktop=path.join(temp,"desktop"), startup=path.join(temp,"startup");
const env={...process.env,TERNPOST_HOME:path.join(temp,"test-profile")};
const wscript=path.join(process.env.SystemRoot,"System32","wscript.exe"), cscript=path.join(process.env.SystemRoot,"System32","cscript.exe");
let launch;

// Generate actual .lnk files in disposable test folders with legacy metadata.
// The old app and data path are unchanged, so login startup entries need no migration.
const seedLinks = String.raw`Option Explicit
Dim sh, fs, app, launcher, executable, folder, desc, lnk
Set sh=CreateObject("WScript.Shell")
Set fs=CreateObject("Scripting.FileSystemObject")
app=WScript.Arguments(0)
folder=WScript.Arguments(1)
desc=WScript.Arguments(2)
launcher=fs.BuildPath(app,"plugins\ternpost\desktop\windows\Launch.vbs")
executable=sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\wscript.exe"
Set lnk=sh.CreateShortcut(fs.BuildPath(folder,"Ternpost Control Room.lnk"))
lnk.TargetPath=executable
lnk.Arguments=Chr(34) & launcher & Chr(34)
lnk.WorkingDirectory=app
lnk.Description=desc
lnk.IconLocation=fs.BuildPath(app,"Ternpost.ico") & ",0"
lnk.WindowStyle=7
lnk.Save`;
try {
  for (const d of [local,extracted,menu,desktop,startup]) await mkdir(d);
  const opts={env,windowsHide:true,timeout:120000};
  await exec(path.join(process.env.SystemRoot,"System32","tar.exe"),["-xf",zip,"-C",extracted],opts);
  await exec(wscript,[path.join(extracted,"Install Codex IM.vbs"),"--check-node"],opts);
  const {install}=await import(pathToFileURL(path.join(setup,"install.mjs")).href);
  const installOpts={setup,local,shortcuts:async(app)=>exec(cscript,["//Nologo","//B",path.join(setup,"shortcuts.vbs"),app,menu,desktop],opts),
    stop:async app=>exec(process.execPath,[path.join(app,"plugins/ternpost/desktop/launch.mjs"),"--stop"],opts)};
  const app=await install(installOpts);
  for(const d of [menu,desktop]) assert.ok((await lstat(path.join(d,"Codex IM.lnk"))).size>100);
  assert.ok(JSON.parse(await readFile(path.join(app,"node_modules/@tencent-connect/qqbot-connector/package.json"))).version);
  launch=path.join(app,"plugins/ternpost/desktop/windows/Launch.vbs");
  const cli=path.join(app,"plugins/ternpost/desktop/launch.mjs");
  const state=async()=>(await exec(process.execPath,[cli,"--status"],opts)).stdout.trim();
  assert.equal(await state(),"stopped");
  await exec(wscript,[launch,"--background"],opts);
  assert.equal(await state(),"running");

  // Simulate the legacy desktop and login files from the same user's 0.3 installation.
  const seed=path.join(temp,"seed-legacy.vbs");
  await writeFile(seed,Buffer.from("\uFEFF"+seedLinks.replace(/\r?\n/g,"\r\n"),"utf16le"));
  const oldDesc="Ternpost Control Room - QQ and WeChat for Codex";
  await exec(cscript,["//NoLogo","//B",seed,app,menu,oldDesc],opts);
  await exec(cscript,["//NoLogo","//B",seed,app,desktop,"Custom user shortcut"],opts);
  const oldMenu=path.join(menu,"Ternpost Control Room.lnk"), custom=path.join(desktop,"Ternpost Control Room.lnk");
  const before=await readFile(custom);
  const startupMarker=path.join(startup,"Ternpost Listener.vbs");
  const pref=path.join(env.TERNPOST_HOME,"desktop-login.json");
  const {loginShortcut}=await import(pathToFileURL(path.join(app,"plugins/ternpost/desktop/startup.mjs")).href);
  await loginShortcut(true,launch,startup);
  const oldStartup=await readFile(startupMarker);
  const oldPref=JSON.stringify({version:1,channels:{qq:"synthetic-test-fingerprint"}});
  await writeFile(pref,oldPref);
  await install(installOpts); // existing test daemon exits normally; no real process/account is touched
  assert.equal(await state(),"stopped");
  await assert.rejects(readFile(oldMenu),{code:"ENOENT"});
  assert.deepEqual(await readFile(custom),before,"Unrelated or user-edited legacy links must remain byte-identical");
  assert.deepEqual(await readFile(startupMarker),oldStartup,"Legacy login entry must be left intact");
  assert.equal(await readFile(pref,"utf8"),oldPref);
  for(const d of [menu,desktop]) assert.ok((await lstat(path.join(d,"Codex IM.lnk"))).size>100);
  await exec(wscript,[launch,"--background"],opts);
  assert.equal(await state(),"running");
  await exec(wscript,[launch,"--stop"],opts);
  assert.equal(await state(),"stopped");
  console.log("PASS: verified ZIP extraction, pinned npm installation, two Windows shortcuts, WSH background start, active manager upgrade, exact old-link migration with unrelated links preserved, login state preserved, reopen and clean stop. No real profile, account or service changed.");
} finally {
  if(launch) await exec(wscript,[launch,"--stop"],{env,windowsHide:true,timeout:20000}).catch(()=>{});
  if(path.dirname(temp)!==os.tmpdir() || !path.basename(temp).startsWith("codex-im-desktop-verify-")) throw Error("Unexpected temp path.");
  await rm(temp,{recursive:true,force:true,maxRetries:3});
}
