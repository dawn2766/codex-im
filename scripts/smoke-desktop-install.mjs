// Windows-only maintainer smoke: pass the desktop ZIP. npm, WSH, filesystem and launcher
// are real, but every directory and Codex IM profile is a new temporary one.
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
const env={
  ...process.env,
  CODEX_IM_TEST_STARTUP_DIR:"1",
  CODEX_IM_TEST_SHORTCUT_DIRS:menu+"|"+desktop,
  CODEX_IM_HOME:path.join(temp,"test-profile"),
  CODEX_HOME:path.join(temp,"codex"),
  LOCALAPPDATA:local,
};
const wscript=path.join(process.env.SystemRoot,"System32","wscript.exe");
const powershell=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
const quotePS=value=>"'"+String(value).replaceAll("'","''")+"'";
let launch;
try {
  for (const d of [local,extracted,menu,desktop,startup]) await mkdir(d);
  const opts={env,windowsHide:true,timeout:120000};
  const ownedLink=path.join(menu,"Codex IM.lnk"), customLink=path.join(desktop,"Codex IM.lnk");
  const legacyApp=path.join(temp,"legacy-app");
  const makeLink = async (link,plugin,description) => {
    const legacyLaunch=path.join(legacyApp,"plugins",plugin,"desktop","windows","Launch.vbs");
    const code = [
      "$ErrorActionPreference='Stop'",
      "$s=(New-Object -ComObject WScript.Shell).CreateShortcut("+quotePS(link)+")",
      "$s.TargetPath="+quotePS(wscript),
      "$s.Arguments="+quotePS('"'+legacyLaunch+'"'),
      "$s.WorkingDirectory="+quotePS(legacyApp),
      "$s.Description="+quotePS(description),
      "$s.Save()",
    ].join(";");
    await exec(powershell,["-NoLogo","-NoProfile","-NonInteractive","-Command",code],opts);
    return readFile(link); // Verify the fixture exists before testing removal.
  };
  await makeLink(ownedLink,"codex-im","Codex IM - QQ and WeChat for Codex");
  await writeFile(customLink,"user-created shortcut");
  const customBefore=await readFile(customLink);
  // Use CreateProcessW for the Unicode working directory. Some Windows tar
  // builds decode the -C argument through the system ANSI code page.
  await exec(path.join(process.env.SystemRoot,"System32","tar.exe"),["-xf",zip],{...opts,cwd:extracted});
  await exec(wscript,[path.join(extracted,"Install Codex IM.vbs"),"--check-node"],opts);
  await assert.rejects(readFile(path.join(setup,"shortcuts.vbs")),{code:"ENOENT"});
  // Run the packaged entry point so its cleanup and manager processes inherit the isolated profile.
  const installer=await realpath(path.join(setup,"install.mjs"));
  const install=()=>exec(process.execPath,[installer],opts);
  await install();
  const app=await realpath(path.join(local,"Programs","Codex IM","app"));
  await assert.rejects(readFile(ownedLink),{code:"ENOENT"},"Owned legacy links must be removed");
  assert.deepEqual(await readFile(customLink),customBefore,"User-created links must remain untouched");
  const plugin=path.join(app,"plugins","codex-im");
  const {interface:ui}=JSON.parse(await readFile(path.join(plugin,".codex-plugin/plugin.json"),"utf8"));
  assert.match(ui.logo,/^\.\/assets\/codex-im-[a-f0-9]+\.png$/);
  assert.equal(ui.composerIcon,ui.logo);
  const png=await readFile(path.join(plugin,ui.logo));
  const ico=await readFile(path.join(app,"Codex-IM-Current.ico"));
  assert.equal(ico.readUInt16LE(2),1,"Expected a Windows icon");
  assert.ok(ico.includes(png),"Windows icon must contain the native plugin logo");
  assert.ok(JSON.parse(await readFile(path.join(app,"node_modules/@tencent-connect/qqbot-connector/package.json"))).version);
  launch=path.join(app,"plugins/codex-im/desktop/windows/Launch.vbs");
  const cli=path.join(app,"plugins/codex-im/desktop/launch.mjs");
  const state=async()=>(await exec(process.execPath,[cli,"--status"],opts)).stdout.trim();
  assert.equal(await state(),"stopped");
  await exec(wscript,[launch,"--background"],opts);
  assert.equal(await state(),"running");
  const startupMarker=path.join(startup,"Codex IM Listener.vbs");
  const pref=path.join(env.CODEX_IM_HOME,"desktop-login.json");
  const {loginShortcut}=await import(pathToFileURL(path.join(app,"plugins/codex-im/desktop/startup.mjs")).href);
  await loginShortcut(true,launch,startup);
  const oldStartup=await readFile(startupMarker);
  assert.ok(oldStartup.toString("utf16le").includes('"'+launch+'"'));
  const oldPref=JSON.stringify({version:1,channels:{qq:"synthetic-test-fingerprint"}});
  await writeFile(pref,oldPref);
  // Exercise cleanup again on upgrade. Only the description distinguishes the custom link.
  const ternpostLink=path.join(desktop,"Ternpost Control Room.lnk");
  const customTernpost=path.join(menu,"Ternpost Control Room.lnk");
  await makeLink(ternpostLink,"ternpost","Ternpost Control Room - QQ and WeChat for Codex");
  const ternpostBefore=await makeLink(customTernpost,"ternpost","User's own shortcut");
  await install(); // existing test daemon exits normally; no real process/account is touched
  assert.equal(await state(),"stopped");
  assert.deepEqual(await readFile(startupMarker),oldStartup,"Login entry must be left intact");
  assert.equal(await readFile(pref,"utf8"),oldPref);
  await assert.rejects(readFile(ownedLink),{code:"ENOENT"},"Owned legacy links must remain removed after upgrade");
  assert.deepEqual(await readFile(customLink),customBefore,"User-created links must remain untouched after upgrade");
  await assert.rejects(readFile(ternpostLink),{code:"ENOENT"},"Upgrade must remove owned Ternpost links");
  assert.deepEqual(await readFile(customTernpost),ternpostBefore,"Upgrade must preserve customized Ternpost links");
  await exec(wscript,[launch,"--background"],opts);
  assert.equal(await state(),"running");
  await exec(wscript,[launch,"--stop"],opts);
  assert.equal(await state(),"stopped");
  console.log("PASS: ZIP extraction, pinned npm install, direct launcher, no shortcut creation, owned Codex IM/Ternpost link removal, custom link preservation, active manager upgrade, login state, reopen and clean stop in an isolated profile.");
} finally {
  if(launch) await exec(wscript,[launch,"--stop"],{env,windowsHide:true,timeout:20000}).catch(()=>{});
  if(path.dirname(temp)!==os.tmpdir() || !path.basename(temp).startsWith("codex-im-desktop-verify-")) throw Error("Unexpected temp path.");
  await rm(temp,{recursive:true,force:true,maxRetries:3});
}
