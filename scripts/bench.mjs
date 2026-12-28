// Local latency, no external requests and no model inference. Not provider throughput.
import { performance } from "node:perf_hooks";
import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { Bridge, makeStore } from "../plugins/codex-im/src/bridge.mjs";
import { config, save } from "../plugins/codex-im/src/config.mjs";
const home = await mkdtemp(path.join(os.tmpdir(), "codex-im-bench-"));
process.env.CODEX_IM_HOME = home;
process.env.CODEX_HOME = path.join(home, "isolated");
try {
  const s = await makeStore("weixin", "fixture"),
    svc = { owner: "o", async send() {} },
    b = new Bridge({ service: svc, store: s, codex: {} });
  const sample = [];
  for (let i = 0; i < 150; i++) {
    const t = performance.now();
    await b.accept({ sender: "o", id: String(i), text: "/status" });
    sample.push(performance.now() - t);
  }
  const t = performance.now();
  for (let i = 0; i < 10000; i++)
    await b.accept({ sender: "o", id: "1", text: "/status" });
  const dup = performance.now() - t;
  sample.sort((a, b) => a - b);
  console.log(
    JSON.stringify(
      {
        node: process.version,
        os: process.platform,
        freshReceipts: sample.length,
        atomicReceiptP50Ms: +sample[75].toFixed(3),
        atomicReceiptP95Ms: +sample[142].toFixed(3),
        replayedReceipts: 10000,
        totalReplayMs: +dup.toFixed(2),
        rssMiB: +(process.memoryUsage().rss / 1048576).toFixed(1),
        dot: process.argv.includes("--dot") ? await dotDispatch() : undefined,
      },
      null,
      2,
    ),
  );
} finally {
  await rm(home, { recursive: true, force: true });
}

// From publish to the injected callback. Use real atomic JSON saves and
// binding checks, without a tunnel, state encryption, DNS or HTTP.
async function dotDispatch() {
  const { dotBindings, dotAccess } =
    await import("../plugins/codex-im/src/dot.mjs");
  const { createDotEvents } =
    await import("../plugins/codex-im/src/dot-events.mjs");
  const cfg = await config();
  cfg.qq.appId = cfg.qq.owner = "fixture";
  await save("qq.auth.json", { fixture: 1 });
  await save("weixin.auth.json", { fixture: 2 });
  cfg.dot = {
    id: randomUUID(),
    tunnelId: "tunnel_fixture",
    bindings: await dotBindings(cfg),
    push: "both",
  };
  await save("config.json", cfg);
  const sample = [];
  let start, done;
  const app = await createDotEvents(
    {
      owner: "fixture",
      load: async () => null,
      save: (s) => save("dot-fixture.json", s),
      authorize: async () =>
        isDeepStrictEqual(await config(), cfg) &&
        (await dotAccess(await config())).channels.includes("qq"),
      execute: async () => true,
      log: (name) => {
        if (name === "dot.accepted") done.resolve();
      },
    },
    async ({ body }) => {
      const now = performance.now();
      const { data, challenge } = JSON.parse(body);
      if (data) sample.push(now - start);
      return { status: 200, body: JSON.stringify({ challenge }) };
    },
  );
  try {
    const response = await app.rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "events/subscribe",
      params: {
        name: "message.created",
        arguments: {},
        delivery: {
          mode: "webhook",
          url: "https://api.openai.com/lab/" + randomUUID(),
          secret: "whsec_" + randomBytes(32).toString("base64"),
        },
      },
    });
    if (!response.result?.id) throw Error("Offline subscription failed.");
    for (let i = 0; i < 100; i++) {
      done = Promise.withResolvers();
      start = performance.now();
      await app.publish({
        channel: "qq",
        message_id: randomUUID(),
        text: "hi",
      });
      const timer = setTimeout(
        () => done.reject(Error("Dispatch timeout.")),
        5000,
      );
      try {
        await done.promise;
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    await app.close();
  }
  sample.sort((a, b) => a - b);
  return {
    events: sample.length,
    mockDispatchP50Ms: +sample[50].toFixed(3),
    mockDispatchP95Ms: +sample[95].toFixed(3),
  };
}
