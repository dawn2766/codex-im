// Local latency, no external requests and no model inference. Not provider throughput.
import { performance } from "node:perf_hooks";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { Bridge, makeStore } from "../plugins/ternpost/src/bridge.mjs";
const home = await mkdtemp(path.join(os.tmpdir(), "ternpost-bench-"));
process.env.TERNPOST_HOME = home;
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
      },
      null,
      2,
    ),
  );
} finally {
  await rm(home, { recursive: true, force: true });
}
