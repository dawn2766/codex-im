#!/usr/bin/env node
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import {
  config,
  defaults,
  save,
  file,
  channelName,
  acquire,
  ensureWorkspace,
  listenerProfile,
} from "./config.mjs";
import {
  notify,
  notifyGroup,
  notifyFile,
  status,
  channel,
} from "./services.mjs";
import { createGroupRouter } from "./qq-groups.mjs";
import { detectCodex, runSetup, persistPairing } from "./setup.mjs";
import { pairQQ } from "./qq.mjs";
import { login } from "./weixin.mjs";
import { imToolSchema } from "./im-tools.mjs";
import { serve } from "./mcp.mjs";
import { listenOwner } from "./owner-request.mjs";
import { Codex } from "./codex.mjs";
import { Bridge, makeStore } from "./bridge.mjs";
import { readExport } from "./files.mjs";
import { permissionName, scopedDirectory } from "./permissions.mjs";
const [cmd, name, ...args] = process.argv.slice(2);
let release, client, stop;
const ac = new AbortController();
const managed =
  cmd === "listen" &&
  args.includes("--managed") &&
  typeof process.send === "function";
const tell = (type) => {
  if (managed && process.connected) process.send({ type }, () => {});
};
const onControl = (m) => {
  if (m?.type === "stop") stop?.();
};
let orphanTimer;
const onDisconnect = () => {
  stop?.();
  // A vendor socket may fail to honor abort. Never keep accepting after parent loss.
  orphanTimer = setTimeout(() => process.exit(1), 8500).unref();
};
if (["listen", "pair", "setup"].includes(cmd)) {
  stop = () => {
    ac.abort();
    client?.close();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  if (managed) {
    process.on("message", onControl);
    process.once("disconnect", onDisconnect);
  }
}
async function listen(name) {
  channelName(name);
  release = await acquire(name, {
    managedId: managed ? process.env.CODEX_IM_LISTENER_ID : undefined,
  });
  const c = await config();
  if (c.qq?.threadId && c.qq.threadId === c.weixin?.threadId)
    throw Error("Choose a different pinned thread for each channel.");
  const workspace = await scopedDirectory(await ensureWorkspace(c.workspace));
  const permission = permissionName(c[name]?.permission);
  const s = await channel(name, c),
    store = await makeStore(name, s.identity, c[name]?.conversationEpoch);
  const codexPath = await detectCodex(c.codexPath);
  if (!codexPath && c.codexPath)
    throw Error("Codex executable missing. Re-detect it in local settings.");
  const runtime = {
    workspace,
    codexPath,
    turnTimeoutMinutes: c.turnTimeoutMinutes,
  };
  const groupConfig = { ...runtime, qq: c.qq };
  client = new Codex({
    ...runtime,
    permission,
    pinnedThread: c[name].threadId,
    imTools: true,
    // Resume dynamic tools only when the saved schema is current.
    toolThread:
      store.data.toolSchema === imToolSchema ? store.data.toolThread : null,
  });
  const relevant = (cfg) => ({
    workspace: cfg.workspace,
    codexPath: cfg.codexPath,
    turnTimeoutMinutes: cfg.turnTimeoutMinutes,
    channel: listenerProfile(cfg, name),
    dot: cfg.dot,
  });
  const expected = relevant(c);
  const verifyConfig = async () => {
    const latest = await config();
    if (!isDeepStrictEqual(expected, relevant(latest))) return false;
    // The group router snapshots this value at the start of each turn.
    groupConfig.qq = latest.qq;
    return true;
  };
  let dot;
  if (c.dot?.tunnelId) {
    try {
      const { connectDot } = await import("./dot.mjs");
      dot = await connectDot({
        cfg: c,
        name,
        service: s,
        signal: ac.signal,
        verifyConfig,
        report: (state) => tell("dot-" + state),
      });
    } catch {
      // An unavailable tunnel or a corrupt optional credential must not
      // prevent local Codex from receiving the owner's private messages.
      tell("dot-error");
    }
  }
  const bridge = new Bridge({
    service: s,
    store,
    codex: client,
    workspace,
    async runScheduled(job, options, signal) {
      // Only model jobs need a worker. Never resume the private chat, attach
      // scheduling tools or contend with an active interactive turn.
      const task = new Codex({
        ...runtime,
        permission: job.permission,
        ephemeral: true,
      });
      try {
        return await task.run(undefined, job.text, () => {}, signal, options);
      } finally {
        task.close();
      }
    },
    dot,
    engine: c[name].engine,
    engineEpoch: c[name].engineEpoch,
    configuredThread: c[name]?.threadId,
    signal: ac.signal,
    permission,
    model: c[name].model,
    effort: c[name].effort,
    prompt: c[name].prompt,
    settingsEpoch: c[name].settingsEpoch,
    verifyConfig,
    async prepareFile(request, options) {
      if (!(await verifyConfig()))
        throw Error("Settings changed. Restart the listener.");
      return readExport(c, name, request, options);
    },
  });
  const groups =
    name === "qq"
      ? createGroupRouter({
          cfg: groupConfig,
          service: s,
          store,
          signal: ac.signal,
          verifyConfig,
        })
      : null;
  console.log(
    "Listening for the bound " +
      name +
      " owner; " +
      permission +
      ". Ctrl+C stops.",
  );
  ac.signal.throwIfAborted();
  const stopRequests = await listenOwner(
    name,
    (request, signal) => bridge.requestOwner(request, signal),
    ac.signal,
  ).catch(() => {
    console.error(
      "Desktop IM questions unavailable. Private chat remains enabled.",
    );
  });
  if (name !== "qq") tell("ready");
  try {
    await s.listen(
      (m) => (m.group ? groups?.accept(m) : bridge.accept(m)),
      ac.signal,
      store,
      tell,
    );
  } finally {
    ac.abort();
    client.close();
    await stopRequests?.();
    await dot?.close();
    await groups?.close();
    await bridge.jobs?.close();
    await bridge.receipts.catch(() => {});
    await bridge.active?.catch(() => {});
    bridge.pages.close();
    s.typing?.close();
  }
}
try {
  if (cmd === "mcp") await serve();
  else if (cmd === "settings") {
    const { openSettings } = await import("./runtime.mjs");
    console.log(await openSettings());
  } else if (cmd === "setup") {
    const result = await runSetup({ signal: ac.signal });
    if (result?.startListener) await listen(result.channel);
  } else if (cmd === "init") {
    await save("config.json", defaults, true);
    console.log("Edit " + file("config.json"));
  } else if (cmd === "doctor")
    console.log(JSON.stringify(await status(), null, 2));
  else if (cmd === "uninstall") {
    const { uninstall } = await import("./uninstall.mjs");
    const uninstallArgs = [name, ...args].filter(Boolean);
    const result = await uninstall({
      confirm: uninstallArgs.includes("--confirm"),
      purgeData: uninstallArgs.includes("--purge-data"),
      removeCompanion: uninstallArgs.includes("--remove-companion"),
    });
    console.log((result.dryRun ? "Dry run. No files were removed.\n" : "Codex IM cleanup completed.\n") + result.actions.map((x) => "- " + x).join("\n"));
  }
  else if (cmd === "pair" && name === "weixin") {
    release = await acquire("weixin");
    if (!args.includes("--replace") && (await status()).weixinPaired)
      throw Error(
        "Already bound. Use pair weixin --replace to re-pair intentionally.",
      );
    const c = await config(),
      auth = await login({ signal: ac.signal });
    await persistPairing({
      prior: c,
      next: {
        ...c,
        weixin: {
          ...c.weixin,
          threadId: "",
          conversationEpoch: randomUUID(),
          settingsEpoch: randomUUID(),
        },
      },
      channel: "weixin",
      auth,
    });
    console.log("Bound the scanning user. No message was sent.");
  } else if (cmd === "pair" && name === "qq") {
    release = await acquire("qq");
    const c = await config();
    if (c.qq?.owner && !args.includes("--replace"))
      throw Error(
        "Already bound. Use pair qq --replace to re-pair intentionally.",
      );
    const secret = process.env.CODEX_IM_QQ_SECRET;
    if (!secret)
      throw Error(
        "For QR setup use setup. For manual pairing supply CODEX_IM_QQ_SECRET locally.",
      );
    const owner = await pairQQ(c.qq?.appId, secret, { signal: ac.signal });
    await persistPairing({
      prior: c,
      next: {
        ...c,
        qq: {
          ...c.qq,
          owner,
          groups: [],
          groupPermission:
            c.qq.groupPermission === "read-only"
              ? "read-only"
              : "workspace-write",
          threadId: "",
          conversationEpoch: randomUUID(),
          settingsEpoch: randomUUID(),
        },
      },
      channel: "qq",
      auth: { secret },
    });
    console.log("QQ owner bound. No message was sent.");
  } else if (cmd === "notify")
    console.log(await notify(channelName(name), args.join(" ")));
  else if (cmd === "notify-group") {
    const target = name === "--openid" ? { groupOpenid: args.shift() } : name;
    const member = args[0] === "--mention" ? args.splice(0, 2)[1] : undefined;
    if (
      !target ||
      !args.length ||
      args[0] === "--openid" ||
      args[0] === "--mention"
    )
      throw Error(
        "Use notify-group (ALIAS | --openid GROUP_OPENID) [--mention MEMBER_OPENID] TEXT",
      );
    console.log(await notifyGroup(target, args.join(" "), member));
  } else if (cmd === "notify-file") {
    const preview = args.length === 2 ? args.shift() : undefined;
    if (
      args.length !== 1 ||
      (preview !== undefined && !["--image", "--video"].includes(preview))
    )
      throw Error(
        'Use notify-file qq|weixin [--image|--video] "path/to/file" (one path).',
      );
    console.log(
      await notifyFile(channelName(name), args[0], {
        image: preview === "--image",
        video: preview === "--video",
      }),
    );
  } else if (cmd === "listen") await listen(name);
  else {
    console.log(
      "Codex IM\n  settings | setup | doctor | uninstall [--confirm] [--purge-data] [--remove-companion] | listen qq|weixin | notify qq|weixin TEXT | notify-group (ALIAS | --openid GROUP_OPENID) [--mention MEMBER_OPENID] TEXT | notify-file qq|weixin [--image|--video] PATH | init | pair qq|weixin | mcp",
    );
    if (cmd) process.exitCode = 2;
  }
} catch (e) {
  if (managed && e.code === "ELISTENERLOCK") tell("external");
  if (managed && e.code === "EREPAIRREQUIRED") tell("repair");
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
  if (managed) {
    process.off("message", onControl);
    process.off("disconnect", onDisconnect);
    clearTimeout(orphanTimer);
    if (process.connected) process.disconnect();
  }
}
