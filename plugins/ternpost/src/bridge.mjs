import { readState, save, stateFile } from "./config.mjs";
import { truncate } from "./net.mjs";
export async function makeStore(channel, identity) {
  let data = await readState(channel, identity),
    tail = Promise.resolve();
  return {
    get data() {
      return data;
    },
    update(patch) {
      const op = tail.then(async () => {
        const next = {
          ...data,
          ...(typeof patch === "function" ? patch(data) : patch),
        };
        await save(stateFile(channel), next);
        data = next;
      });
      tail = op.catch(() => {});
      return op;
    },
  };
}
export class Bridge {
  constructor({ service, store, codex, configuredThread = "", signal }) {
    Object.assign(this, { service, store, codex, configuredThread, signal });
    this.receipts = Promise.resolve();
    this.busy = false;
    this.active = null;
    this.queueSize = 0;
  }
  accept(m) {
    // Foreign senders are ignored before a disk write, a reply, or a Codex call.
    if (
      this.signal?.aborted ||
      m.sender !== this.service.owner ||
      !m.id ||
      !m.text?.trim()
    )
      return Promise.resolve();
    if (this.queueSize >= 32) return Promise.resolve(); // bounded ingress under a burst
    this.queueSize++;
    const op = this.receipts.then(() => this.record(m));
    this.receipts = op
      .catch(() => {})
      .finally(() => {
        this.queueSize--;
      });
    return this.receipts.then(() => op);
  }
  async record(m) {
    if (this.signal?.aborted) return;
    if ((this.store.data.seen || []).includes(m.id)) return;
    // Persist before executing: at-most-once within the replay window, not a durable work queue.
    await this.store.update((s) => ({
      seen: [...(s.seen || []).slice(-511), m.id],
      ...(m.reply ? { reply: m.reply } : {}),
    }));
    const text = m.text.trim();
    if (text === "/status")
      return this.reply(
        this.busy ? "Ternpost: Codex is working." : "Ternpost: ready.",
        m.reply,
      );
    if (this.busy)
      return this.reply(
        "Ternpost: one request is running; send again after it finishes.",
        m.reply,
      );
    if (Array.from(text).length > 6000)
      return this.reply("Please use 6,000 characters or fewer.", m.reply);
    this.busy = true;
    this.active = (async () => {
      let output;
      try {
        const bound = this.configuredThread || this.store.data.thread;
        output = await this.codex.run(
          bound,
          text,
          (id) => this.store.update({ thread: id }),
          this.signal,
        );
      } catch {
        output =
          "The request did not finish normally. Check your local Codex thread and bridge configuration before retrying.";
      }
      if (!this.signal?.aborted) await this.reply(truncate(output), m.reply);
    })()
      .catch(() => console.error("Delivery not confirmed; not replayed."))
      .finally(() => {
        this.busy = false;
        this.active = null;
      });
  }
  async reply(text, context) {
    try {
      await this.service.send(text, context);
    } catch {
      console.error("Message delivery was not confirmed; not retried.");
    }
  }
}
