// Isolated source/installation roots. These tests never call npm, WSH or the owner's Codex/IM profile.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { install } from "../packaging/windows/install.mjs";

const hash = data => createHash("sha256").update(data).digest("hex");
async function fixture(t) {
  const top=await fs.mkdtemp(path.join(os.tmpdir(),"codex-im-installer-test-"));
  t.after(()=>fs.rm(top,{recursive:true,force:true}));
  const local=path.join(top,"fake-local"), setup=path.join(top,"extracted","setup"), source=path.join(top,"extracted","app");
  for (const dir of [local,setup,source]) await fs.mkdir(dir,{recursive:true});
  const release=async(version="0.3.0", bad={})=>{
    const name="codex-im";
    const data={
      "package.json": JSON.stringify({name,version}),
      "package-lock.json":JSON.stringify({name,version,lockfileVersion:3,packages:{"":{}}}),
      "Codex-IM-Current.ico":"test icon",
      "plugins/codex-im/desktop/launch.mjs":"// test\n",
      "plugins/codex-im/desktop/server.mjs":"// test\n",
      "plugins/codex-im/desktop/windows/Launch.vbs":"' test\n",
      ...bad
    };
    const manifest={product:"io.github.dawn2766.codex-im.desktop",version,files:{}};
    for (const [n,s] of Object.entries(data)) {
      await fs.mkdir(path.dirname(path.join(source,n)),{recursive:true});
      await fs.writeFile(path.join(source,n),s);
      manifest.files[n]=hash(s);
    }
    await fs.writeFile(path.join(setup,"manifest.json"), JSON.stringify(manifest));
  };
  await release();
  const calls=[];
  const opts={setup,local,fetch:async()=>{calls.push("fetch");},stop:async()=>{calls.push("stop");},shortcuts:async()=>{calls.push("shortcuts");}};
  return {top,local,source,setup,release,calls,opts};
}
test("fresh install / update preserve profile and stop only a marked previous install",async t=>{
  const f=await fixture(t), user=path.join(f.local,"codex-im");
  await fs.mkdir(user); await fs.writeFile(path.join(user,"sentinel"),"unchanged");
  const active=await install(f.opts);
  assert.equal(path.relative(active,await fs.realpath(path.join(f.local,"Programs","Codex IM","app"))),"");
  assert.equal(await fs.readFile(path.join(active,".codex-im-owner"),"utf8"),"io.github.dawn2766.codex-im.desktop");
  assert.equal(await fs.readFile(path.join(active,"Codex-IM-Current.ico"),"utf8"),"test icon");
  assert.deepEqual(f.calls,["fetch","shortcuts"]);
  await f.release("0.3.1");await install(f.opts);
  assert.deepEqual(f.calls,["fetch","shortcuts","fetch","stop","shortcuts"]);
  assert.equal(JSON.parse(await fs.readFile(path.join(active,"package.json"))).version,"0.3.1");
  assert.equal(await fs.readFile(path.join(user,"sentinel"),"utf8"),"unchanged");
  assert.deepEqual((await fs.readdir(path.dirname(active))).sort(),[".codex-im-owner","app"]);
});
test("install and upgrade without registering any shortcuts", async t => {
  const f = await fixture(t);
  const options = { ...f.opts, shortcuts: null };
  const app = await install(options);
  await f.release("0.3.1");
  assert.equal(await install(options), app);
  assert.deepEqual(f.calls, ["fetch", "fetch", "stop"]);
});
test("a failed download never stops the current install; shortcut failure restores it",async t=>{
  const f=await fixture(t), active=await install(f.opts);
  await f.release("0.3.1");
  await assert.rejects(install({...f.opts,fetch:async()=>{throw Error("offline");}}),{installCode:4});
  assert.ok(!f.calls.includes("stop"));
  await assert.rejects(install({...f.opts,shortcuts:async()=>{throw Error("shortcuts");}}),/shortcuts/);
  assert.equal(JSON.parse(await fs.readFile(path.join(active,"package.json"))).version,"0.3.0");
  await assert.rejects(install({...f.opts,stop:async()=>{throw Error("in use");}}),{installCode:5});
  assert.deepEqual((await fs.readdir(path.dirname(active))).sort(),[".codex-im-owner","app"]);
});
test("resume the selected desktop watcher from the winning install on upgrade and rollback",async t=>{
  const f=await fixture(t), helper={"plugins/codex-im/desktop/follow.mjs":"// helper"};
  const versions=[];
  const opts={...f.opts,resume:async app=>{
    versions.push(JSON.parse(await fs.readFile(path.join(app,"package.json"),"utf8")).version);
  }};
  await f.release("0.3.0",helper);
  await install(opts);
  assert.deepEqual(versions,[]);
  await f.release("0.3.1",helper);
  await install(opts);
  await f.release("0.3.2",helper);
  await assert.rejects(install({...opts,shortcuts:async()=>{throw Error("blocked");}}),/blocked/);
  assert.deepEqual(versions,["0.3.1","0.3.1"]);
});
test("refuse unmarked install root and mismatched payload without touching user files",async t=>{
  const f=await fixture(t), other=path.join(f.local,"Programs","Codex IM");
  await fs.mkdir(other,{recursive:true}); await fs.writeFile(path.join(other,"mine"),"do not change");
  await assert.rejects(install(f.opts),{installCode:6});
  assert.equal(await fs.readFile(path.join(other,"mine"),"utf8"),"do not change");
  await fs.mkdir(f.local+"X"); await fs.appendFile(path.join(f.source,"plugins/codex-im/desktop/server.mjs"),"change");
  await assert.rejects(install({...f.opts,local:f.local+"X"}),{installCode:3});
  assert.equal(f.calls.length,0);
});
test("reject a missing shortcut icon or a different npm package before stopping the existing installation",async t=>{
  const f=await fixture(t), active=await install(f.opts);
  const file=path.join(f.setup,"manifest.json");
  const manifest=JSON.parse(await fs.readFile(file,"utf8"));
  delete manifest.files["Codex-IM-Current.ico"];
  await fs.writeFile(file,JSON.stringify(manifest));
  await assert.rejects(install(f.opts),{installCode:3});
  const other={name:"other-app",version:"0.3.1"};
  await f.release(other.version,{
    "package.json":JSON.stringify(other),
    "package-lock.json":JSON.stringify({...other,lockfileVersion:3,packages:{"":{}}}),
  });
  await assert.rejects(install(f.opts),{installCode:3});
  assert.deepEqual(f.calls,["fetch","shortcuts"]);
  assert.equal(JSON.parse(await fs.readFile(path.join(active,"package.json"))).version,"0.3.0");
});
test("an existing install operation is never interrupted or unlocked",async t=>{
  const f=await fixture(t), current=await install(f.opts);
  const lock=path.join(path.dirname(current),".install-lock");await fs.writeFile(lock,"held");
  await assert.rejects(install(f.opts),{installCode:6});
  assert.equal(await fs.readFile(lock,"utf8"),"held");
});

test("refuse source and target junction or symlink aliases (including intermediate directories)",async t=>{
  const f=await fixture(t);
  const link=path.join(f.top,"source-link");
  const kind=process.platform==="win32"?"junction":"dir";
  await fs.symlink(path.dirname(f.setup),link,kind);
  await assert.rejects(install({...f.opts,setup:path.join(link,"setup")}),{installCode:3});
  assert.equal(f.calls.length,0);
  const target=path.join(f.local,"Programs");
  const unrelated=path.join(f.top,"separate-directory");
  await fs.mkdir(unrelated); await fs.symlink(unrelated,target,kind);
  await assert.rejects(install(f.opts),{installCode:6});
  assert.deepEqual(await fs.readdir(unrelated),[]);
});

test("Windows short-name aliases for TEMP and LOCALAPPDATA are accepted",{skip:process.platform!=="win32"},async t=>{
  const f=await fixture(t);
  // Resolve genuine Win32 8.3 names from the fixture (short-name creation can be disabled per volume).
  const ps=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  const code = [
    'Add-Type @"',
    'using System.Runtime.InteropServices;',
    'public class ShortPaths {',
    ' [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]',
    ' public static extern uint GetShortPathName(string full, System.Text.StringBuilder result, uint length);',
    '}',
    '"@',
    '$b=New-Object Text.StringBuilder 32768',
    'if([ShortPaths]::GetShortPathName($env:CODEX_IM_TEST_ALIASED_ROOT,$b,$b.Capacity) -eq 0){exit 1}',
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    '[Console]::Write($b.ToString())'
  ].join("\n");
  const {stdout}=await promisify(execFile)(ps,["-NoLogo","-NoProfile","-NonInteractive","-Command",code],
    {windowsHide:true,env:{...process.env,CODEX_IM_TEST_ALIASED_ROOT:f.top},timeout:20000});
  const short=stdout.trim();
  const real=await fs.realpath(f.top);
  assert.equal(path.relative(await fs.realpath(short),real),"");
  if(path.relative(short,real)==="") {
    t.diagnostic("8.3 creation is disabled here; verified actual Win32 path and case-alias fallback.");
  } else t.diagnostic("Actual Win32 8.3 alias differs from canonical path.");
  const active=await install({...f.opts,setup:path.join(short,"extracted","setup"),local:path.join(short,"fake-local")});
  assert.equal(path.relative(await fs.realpath(active),path.join(real,"fake-local","Programs","Codex IM","app")),"");
  assert.deepEqual(f.calls,["fetch","shortcuts"]);
});
