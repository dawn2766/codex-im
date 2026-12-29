import { fileURLToPath } from "node:url";
import path from "node:path";
import { createStartup } from "./startup.mjs";
import { createPicker } from "./browse.mjs";
import { openHttp } from "./http.mjs";
import { createSettings } from "./settings.mjs";
import { createSupervisor, recentEvents } from "./supervisor.mjs";
import { startControl } from "./launch.mjs";
import { readFile } from "node:fs/promises";

// The companion and native MCP plugin share the original owner-local configuration.
// No listener or pairing flow starts just because the user opens the control room.
export async function runDesktop() {
  const settings = await createSettings(),
    supervisor = await createSupervisor();
  const { version } = JSON.parse(
    await readFile(
      new URL("../.codex-plugin/plugin.json", import.meta.url),
      "utf8",
    ),
  );
  const startup = createStartup(supervisor);
  let web, control, closing;
  const exitSignal = new AbortController();
  const close = () =>
    (closing ??= (async () => {
      // First prevent any new requests, then cancel owner operations and reap children.
      exitSignal.abort();
      await web?.close();
      await Promise.allSettled([settings.close(), supervisor.close()]);
      await startup.idle();
      await control?.close();
    })());
  const state = async () => {
    const [value, qq, weixin, login, events] = await Promise.all([
      settings.snapshot(),
      supervisor.status("qq"),
      supervisor.status("weixin"),
      startup.snapshot(),
      recentEvents(),
    ]);
    const { bound, ...rest } = value;
    if (rest.dot.status === "ready") {
      const states = [qq.dot, weixin.dot];
      rest.dot.status =
        ["subscribed", "listening", "starting", "error"].find((s) =>
          states.includes(s),
        ) || "ready";
    }
    return {
      ...rest,
      version,
      temporaryPort: web.temporaryPort,
      startup: login,
      diagnostics: [...(rest.diagnostics || []), ...events],
      platform: process.platform,
      browseSupported: process.platform === "win32",
      channels: {
        qq: { ...qq, bound: !!bound.qq },
        weixin: { ...weixin, bound: !!bound.weixin },
      },
    };
  };
  const actions = {
    state,
    startup: (b) => startup.set(b),
    browse: createPicker({ signal: exitSignal.signal }),
    quit: () => {
      setImmediate(() => void close());
      return { ok: true };
    },
    detect: () => settings.detect(),
    models: () => settings.models(),
    config: (b) => settings.configure(b, supervisor),
    dot: (b) => settings.dot(b),
    pair: (b) => settings.pair(b),
    answer: (b) => settings.answer(b),
    cancel: () => settings.cancel(),
    unbind: (b) => settings.unbind(b),
    async start({ channel }) {
      if (settings.writing) throw Error("Settings are being saved.");
      const s = await settings.snapshot();
      if (!s.bound[channel] || !s.config.workspace)
        throw Object.assign(Error("bound workspace required"), {
          publicMessage:
            "请先绑定该渠道并选择工作区。Pair the channel and select a workspace first.",
        });
      await startup.start(channel);
      return { ok: true };
    },
    async stop({ channel }) {
      if (settings.writing) throw Error("Settings are being saved.");
      await supervisor.stop(channel);
      return { ok: true };
    },
  };
  try {
    web = await openHttp({ actions });
    control = await startControl({
      url: web.origin + "/",
      shutdown: close,
      onLogin: startup.restore,
    });
    return { close };
  } catch (e) {
    await close();
    throw e;
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const app = await runDesktop();
    const end = () => {
      void app.close().catch(() => {
        process.exitCode = 1;
      });
    };
    process.once("SIGTERM", end);
    process.once("SIGINT", end);
  } catch {
    process.exitCode = 1;
  } // Never persist scoped paths, keys or upstream responses.
}
