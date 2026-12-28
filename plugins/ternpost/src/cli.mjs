#!/usr/bin/env node
import { isAbsolute } from "node:path";
import { stat } from "node:fs/promises";
import {
  config,
  defaults,
  save,
  file,
  channelName,
  saveCredential,
  saveWeixin,
  acquire,
} from "./config.mjs";
import { notify, status, channel } from "./services.mjs";
import { pairQQ } from "./qq.mjs";
import { login } from "./weixin.mjs";
import { serve } from "./mcp.mjs";
import { Codex } from "./codex.mjs";
import { Bridge, makeStore } from "./bridge.mjs";
const [cmd, name, ...args] = process.argv.slice(2);
let release, client, stop;
const ac = new AbortController();
if (cmd === "listen" || cmd === "pair") {
  stop = () => {
    ac.abort();
    client?.close();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
try {
  if (cmd === "mcp") await serve();
  else if (cmd === "init") {
    await save("config.json", defaults, true);
    console.log("Edit " + file("config.json"));
  } else if (cmd === "doctor")
    console.log(JSON.stringify(await status(), null, 2));
  else if (cmd === "pair" && name === "weixin") {
    release = await acquire("weixin");
    if (!args.includes("--replace") && (await status()).weixinPaired)
      throw Error(
        "Already bound. Use pair weixin --replace to re-pair intentionally.",
      );
    await saveWeixin(await login({ signal: ac.signal }));
    console.log("Bound the scanning user. No message was sent.");
  } else if (cmd === "pair" && name === "qq") {
    release = await acquire("qq");
    const c = await config();
    if (c.qq?.owner && !args.includes("--replace"))
      throw Error(
        "Already bound. Use pair qq --replace to re-pair intentionally.",
      );
    const secret = process.env.TERNPOST_QQ_SECRET;
    if (!secret) throw Error("Supply TERNPOST_QQ_SECRET for pairing only.");
    const owner = await pairQQ(c.qq?.appId, secret, { signal: ac.signal });
    await saveCredential("qq", { secret });
    await save("config.json", { ...c, qq: { ...c.qq, owner } });
    console.log("QQ owner bound. No message was sent.");
  } else if (cmd === "notify") {
    console.log(await notify(channelName(name), args.join(" ")));
  } else if (cmd === "listen") {
    channelName(name);
    const c = await config();
    if (c.qq?.threadId && c.qq.threadId === c.weixin?.threadId)
      throw Error("Choose a different thread for each channel.");
    if (!isAbsolute(c.workspace) || !(await stat(c.workspace)).isDirectory())
      throw Error("Set workspace to an existing absolute directory first.");
    release = await acquire(name);
    const s = await channel(name, c),
      store = await makeStore(name, s.identity);
    client = new Codex(c);
    const bridge = new Bridge({
      service: s,
      store,
      codex: client,
      configuredThread: c[name]?.threadId,
      signal: ac.signal,
    });
    console.log("Listening for the bound " + name + " owner. Ctrl+C stops.");
    await s.listen((m) => bridge.accept(m), ac.signal, store);
  } else {
    console.log(
      "Ternpost · 燕邮\n  init | doctor | pair qq|weixin | listen qq|weixin | notify qq|weixin TEXT | mcp",
    );
    if (cmd) process.exitCode = 2;
  }
} catch (e) {
  if (e.name !== "AbortError") {
    console.error(
      e.code === "EEXIST"
        ? "Configuration already exists; not overwritten."
        : e.message,
    );
    process.exitCode = 1;
  }
} finally {
  if (stop) {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
  client?.close();
  if (release) await release();
}
