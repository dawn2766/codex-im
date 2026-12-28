// Windows-only maintainer smoke: pass the desktop ZIP. npm, WSH, filesystem and launcher
// are real, but every directory, shortcut and Codex IM profile is a new temporary one.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, rm, readFile, writeFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const exec = promisify(execFile);
if (process.platform !== "win32" || !process.argv[2]) throw Error("Usage on Windows: node scripts/smoke-desktop-install.mjs path/to/desktop.zip");
const zip=await realpath(process.argv[2]);
const temp=await mkdtemp(path.join(os.tmpdir(),"codex-im-desktop-verify-"));
const local=path.join(temp,"local"), extracted=path.join(temp,"Codex IM 安装"), setup=path.join(extracted,"setup");
const menu=path.join(temp,"menu"), desktop=path.join(temp,"desktop"), startup=path.join(temp,"startup");
const env={...process.env,CODEX_IM_TEST_STARTUP_DIR:"1",CODEX_IM_HOME:path.join(temp,"test-profile"),CODEX_HOME:path.join(temp,"codex"),LOCALAPPDATA:local};
const wscript=path.join(process.env.SystemRoot,"System32","wscript.exe"), cscript=path.join(process.env.SystemRoot,"System32","cscript.exe");
let launch;

// Inspect Windows' actual serialization. Launch via the saved target and arguments,
// with a background switch so the smoke test never opens the user's browser.
const checkLink = String.raw`Option Explicit
Dim sh, fs, app, launcher, executable, lnk, icon
Set sh=CreateObject("WScript.Shell")
Set fs=CreateObject("Scripting.FileSystemObject")
app=WScript.Arguments(0)
launcher=fs.BuildPath(app,"plugins\codex-im\desktop\windows\Launch.vbs")
executable=sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\wscript.exe"
icon=fs.BuildPath(app,"Codex-IM-Current.ico")
Set lnk=sh.CreateShortcut(WScript.Arguments(1))
If StrComp(lnk.TargetPath,executable,vbTextCompare) <> 0 Then WScript.Quit 11
If StrComp(lnk.Arguments,Chr(34) & launcher & Chr(34),vbTextCompare) <> 0 Then WScript.Quit 12
If StrComp(lnk.WorkingDirectory,app,vbTextCompare) <> 0 Then WScript.Quit 13
If StrComp(Replace(lnk.IconLocation,", ",","),icon & ",0",vbTextCompare) <> 0 Then WScript.Quit 14
If Not fs.FileExists(icon) Then WScript.Quit 15
Select Case WScript.Arguments(2)
  Case "launch"
    sh.CurrentDirectory=lnk.WorkingDirectory
    WScript.Quit sh.Run(Chr(34) & lnk.TargetPath & Chr(34) & " " & lnk.Arguments & " --background",0,True)
  Case "custom"
    lnk.Description="User's own shortcut"
    lnk.Save
  Case "stale-icon"
    lnk.IconLocation=executable & ",0"
    lnk.Save
End Select`;
try {
  for (const d of [local,extracted,menu,desktop,startup]) await mkdir(d);
  const opts={env,windowsHide:true,timeout:120000};
  // Use CreateProcessW for the Unicode working directory. Some Windows tar
  // builds decode the -C argument through the system ANSI code page.
  await exec(path.join(process.env.SystemRoot,"System32","tar.exe"),["-xf",zip],{...opts,cwd:extracted});
  await exec(wscript,[path.join(extracted,"Install Codex IM.vbs"),"--check-node"],opts);
  const {install}=await import(pathToFileURL(path.join(setup,"install.mjs")).href);
  const shortcuts=async app=>exec(cscript,["//Nologo","//B",path.join(setup,"shortcuts.vbs"),app,menu,desktop],opts);
  const installOpts={setup,local,shortcuts,
    resume:async app=>exec(process.execPath,[path.join(app,"plugins/codex-im/desktop/launch.mjs"),"--resume-follow"],opts),
    stop:async app=>exec(process.execPath,[path.join(app,"plugins/codex-im/desktop/launch.mjs"),"--stop"],opts)};
  const app=await install(installOpts);
  assert.equal(path.relative(app,await realpath(path.join(local,"Programs","Codex IM","app"))),"");
  // A refreshed .lnk must actually show the same artwork as the native plugin.
  const plugin=path.join(app,"plugins","codex-im");
  const {interface:ui}=JSON.parse(await readFile(path.join(plugin,".codex-plugin/plugin.json"),"utf8"));
  assert.match(ui.logo,/^\.\/assets\/codex-im-[a-f0-9]+\.png$/);
  assert.equal(ui.composerIcon,ui.logo);
  const png=await readFile(path.join(plugin,ui.logo));
  const ico=await readFile(path.join(app,"Codex-IM-Current.ico"));
  assert.equal(ico.readUInt16LE(2),1,"Expected a Windows icon");
  assert.ok(ico.includes(png),"Windows icon must contain the native plugin logo");
  const script=path.join(temp,"check-shortcut.vbs");
  await writeFile(script,Buffer.from("\uFEFF"+checkLink.replace(/\r?\n/g,"\r\n"),"utf16le"));
  const menuLink=path.join(menu,"Codex IM.lnk"), desktopLink=path.join(desktop,"Codex IM.lnk");
  const inspect=(link,action="verify")=>exec(cscript,["//NoLogo","//B",script,app,link,action],opts);
  assert.ok(JSON.parse(await readFile(path.join(app,"node_modules/@tencent-connect/qqbot-connector/package.json"))).version);
  launch=path.join(app,"plugins/codex-im/desktop/windows/Launch.vbs");
  const cli=path.join(app,"plugins/codex-im/desktop/launch.mjs");
  const state=async()=>(await exec(process.execPath,[cli,"--status"],opts)).stdout.trim();
  assert.equal(await state(),"stopped");
  await inspect(menuLink,"launch");
  assert.equal(await state(),"running");

  // Neither shortcut may change if the second is owned by someone else.
  const originalDesktop=await readFile(desktopLink);
  await inspect(desktopLink,"custom");
  await inspect(menuLink,"stale-icon");
  const before=await Promise.all([readFile(menuLink),readFile(desktopLink)]);
  await assert.rejects(shortcuts(app),{code:1});
  assert.deepEqual(await Promise.all([readFile(menuLink),readFile(desktopLink)]),before);
  await writeFile(desktopLink,originalDesktop);
  const startupMarker=path.join(startup,"Codex IM Listener.vbs");
  const pref=path.join(env.CODEX_IM_HOME,"desktop-login.json");
  const {loginShortcut}=await import(pathToFileURL(path.join(app,"plugins/codex-im/desktop/startup.mjs")).href);
  await loginShortcut(true,launch,startup);
  const oldStartup=await readFile(startupMarker);
  assert.ok(oldStartup.toString("utf16le").includes('"'+launch+'"'));
  const oldPref=JSON.stringify({version:1,channels:{qq:"synthetic-test-fingerprint"}});
  await writeFile(pref,oldPref);
  await install(installOpts); // existing test daemon exits normally; no real process/account is touched
  assert.equal(await state(),"stopped");
  assert.deepEqual(await readFile(startupMarker),oldStartup,"Login entry must be left intact");
  assert.equal(await readFile(pref,"utf8"),oldPref);
  await inspect(menuLink);
  await inspect(desktopLink,"launch");
  assert.equal(await state(),"running");
  await exec(wscript,[launch,"--stop"],opts);
  assert.equal(await state(),"stopped");
  console.log("PASS: ZIP extraction, pinned npm install, quoted Windows launch paths, both shortcut icons, custom shortcut protection, active manager upgrade, login state, reopen and clean stop in an isolated profile.");
} finally {
  if(launch) await exec(wscript,[launch,"--stop"],{env,windowsHide:true,timeout:20000}).catch(()=>{});
  if(path.dirname(temp)!==os.tmpdir() || !path.basename(temp).startsWith("codex-im-desktop-verify-")) throw Error("Unexpected temp path.");
  await rm(temp,{recursive:true,force:true,maxRetries:3});
}
