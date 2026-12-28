// Windows-only maintainer smoke: pass the desktop ZIP. npm, WSH, filesystem and launcher
// are real, but every directory, shortcut and Ternpost profile is a new temporary one.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, rm, lstat, readFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const exec = promisify(execFile);
if (process.platform !== "win32" || !process.argv[2]) throw Error("Usage on Windows: node scripts/smoke-desktop-install.mjs path/to/desktop.zip");
const zip=await realpath(process.argv[2]);
const temp=await mkdtemp(path.join(os.tmpdir(),"ternpost-desktop-verify-"));
const local=path.join(temp,"local"), extracted=path.join(temp,"release"), setup=path.join(extracted,"setup");
const menu=path.join(temp,"menu"), desktop=path.join(temp,"desktop");
const env={...process.env,TERNPOST_HOME:path.join(temp,"test-profile")};
const wscript=path.join(process.env.SystemRoot,"System32","wscript.exe"), cscript=path.join(process.env.SystemRoot,"System32","cscript.exe");
let launch;
try {
  for (const d of [local,extracted,menu,desktop]) await mkdir(d);
  const opts={env,windowsHide:true,timeout:120000};
  await exec(path.join(process.env.SystemRoot,"System32","tar.exe"),["-xf",zip,"-C",extracted],opts);
  await exec(wscript,[path.join(extracted,"Install Ternpost.vbs"),"--check-node"],opts);
  const {install}=await import(pathToFileURL(path.join(setup,"install.mjs")).href);
  const installOpts={setup,local,shortcuts:async(app)=>exec(cscript,["//Nologo","//B",path.join(setup,"shortcuts.vbs"),app,menu,desktop],opts),
    stop:async app=>exec(process.execPath,[path.join(app,"plugins/ternpost/desktop/launch.mjs"),"--stop"],opts)};
  const app=await install(installOpts);
  for(const d of [menu,desktop]) assert.ok((await lstat(path.join(d,"Ternpost Control Room.lnk"))).size>100);
  assert.ok(JSON.parse(await readFile(path.join(app,"node_modules/@tencent-connect/qqbot-connector/package.json"))).version);
  launch=path.join(app,"plugins/ternpost/desktop/windows/Launch.vbs");
  const cli=path.join(app,"plugins/ternpost/desktop/launch.mjs");
  const state=async()=>(await exec(process.execPath,[cli,"--status"],opts)).stdout.trim();
  assert.equal(await state(),"stopped");
  await exec(wscript,[launch,"--background"],opts);
  assert.equal(await state(),"running");
  await install(installOpts); // existing daemon exits normally; no real process/account is touched
  assert.equal(await state(),"stopped");
  await exec(wscript,[launch,"--background"],opts);
  assert.equal(await state(),"running");
  await exec(wscript,[launch,"--stop"],opts);
  assert.equal(await state(),"stopped");
  console.log("PASS: verified ZIP extraction, pinned npm installation, two Windows shortcuts, WSH background start, update of an active test manager, reopen and clean stop. No real profile, account or service changed.");
} finally {
  if(launch) await exec(wscript,[launch,"--stop"],{env,windowsHide:true,timeout:20000}).catch(()=>{});
  if(path.dirname(temp)!==os.tmpdir() || !path.basename(temp).startsWith("ternpost-desktop-verify-")) throw Error("Unexpected temp path.");
  await rm(temp,{recursive:true,force:true,maxRetries:3});
}
