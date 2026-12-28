import { readState, save, stateFile } from "./config.mjs";
import { truncate } from "./net.mjs";
import { presetName, permissionName, PRESETS } from "./permissions.mjs";
export async function makeStore(channel, identity, conversationEpoch) {
  let data = await readState(channel, identity),
    tail = Promise.resolve();
  if (conversationEpoch && data.conversationEpoch !== conversationEpoch) {
    data = { ...data, conversationEpoch, thread: null };
    await save(stateFile(channel), data);
  }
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
  constructor({
    service,
    store,
    codex,
    configuredThread = "",
    signal,
    permission = "read-only",
    preset = "assistant",
    prepareFile,
    verifyConfig,
  }) {
    Object.assign(this, {
      service,
      store,
      codex,
      configuredThread,
      signal,
      permission: permissionName(permission),
      initialPreset: presetName(preset),
      prepareFile,
      verifyConfig,
    });
    this.receipts = Promise.resolve();
    this.busy = false;
    this.active = null;
    this.queueSize = 0;
  }
  get preset() {
    const s = this.store.data;
    return s.presetBase === this.initialPreset &&
      Object.hasOwn(PRESETS, s.preset)
      ? s.preset
      : this.initialPreset;
  }
  accept(m) {
    // Ignore foreign senders before disk, reply or Codex.
    if (
      this.signal?.aborted ||
      m.sender !== this.service.owner ||
      !m.id ||
      !m.text?.trim() ||
      this.queueSize >= 32
    )
      return Promise.resolve();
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
    if (this.signal?.aborted || (this.store.data.seen || []).includes(m.id))
      return;
    await this.store.update((s) => ({
      seen: [...(s.seen || []).slice(-511), m.id],
      ...(m.reply ? { reply: m.reply } : {}),
    }));
    if (this.verifyConfig && !(await this.verifyConfig()))
      return this.reply(
        "Local settings changed; restart this listener before continuing.",
        m.reply,
      );
    const text = m.text.trim();
    if (text === "/status")
      return this.reply(
        "Codex IM: " +
          (this.busy ? "Codex is working." : "ready.") +
          " Role=" +
          this.preset +
          "; permission=" +
          this.permission +
          ".",
        m.reply,
      );
    if (text === "/help")
      return this.reply(
        "Send a task as plain text. /status, /preset [assistant|reviewer|developer], /new, /file <path>. Permissions and identity can only be configured locally.",
        m.reply,
      );
    if (text === "/preset")
      return this.reply(
        "Current role: " +
          this.preset +
          ". Choose /preset assistant, /preset reviewer, or /preset developer. Permissions do not change.",
        m.reply,
      );
    if (this.busy)
      return this.reply(
        "Codex IM: one request is running; send again after it finishes.",
        m.reply,
      );
    if (text.startsWith("/preset ")) {
      const choice = text.slice(8).trim();
      if (!Object.hasOwn(PRESETS, choice))
        return this.reply("Choose assistant, reviewer, or developer.", m.reply);
      await this.store.update({
        preset: choice,
        presetBase: this.initialPreset,
      });
      return this.reply(
        "Role: " +
          choice +
          ". Local permission remains " +
          this.permission +
          ".",
        m.reply,
      );
    }
    if (text === "/new") {
      if (this.configuredThread)
        return this.reply(
          "A thread is pinned by local configuration. Change it locally first.",
          m.reply,
        );
      await this.store.update({ thread: null });
      return this.reply(
        "Next plain-text task starts a new conversation.",
        m.reply,
      );
    }
    if (text === "/file" || text.startsWith("/file ")) {
      const request = text.slice(5).trim();
      if (!request || !this.prepareFile)
        return this.reply(
          "Choose an export file in local setup, then send /file relative/path.ext.",
          m.reply,
        );
      this.begin(async () => {
        try {
          const descriptor = await this.prepareFile(request);
          this.signal?.throwIfAborted();
          await this.service.sendFile(descriptor, m.reply, this.signal);
        } catch (e) {
          if (!this.signal?.aborted)
            await this.reply(
              "Native file was not confirmed. Verify the allowed directory, file size and messaging permission locally. Do not assume it was delivered.",
              m.reply,
            );
        }
      });
      return;
    }
    if (text.startsWith("/"))
      return this.reply(
        "Unrecognized command. Send /help, or use plain text for a task.",
        m.reply,
      );
    if (Array.from(text).length > 6000)
      return this.reply("Please use 6,000 characters or fewer.", m.reply);
    this.begin(async () => {
      let output;
      try {
        output = await this.codex.run(
          this.configuredThread || this.store.data.thread,
          text,
          (id) => this.store.update({ thread: id }),
          this.signal,
          { preset: this.preset },
        );
      } catch {
        output =
          "The request did not finish normally. Check your local Codex thread and bridge configuration before retrying.";
      }
      if (!this.signal?.aborted) await this.reply(truncate(output), m.reply);
    });
  }
  begin(task) {
    this.busy = true;
    this.active = Promise.resolve()
      .then(() => {
        this.signal?.throwIfAborted();
        return task();
      })
      .catch(() =>
        console.error("Delivery or execution not confirmed; not replayed."),
      )
      .finally(() => {
        this.busy = false;
        this.active = null;
      });
  }
  async reply(text, context) {
    try {
      if (!this.signal?.aborted)
        await this.service.send(text, context, this.signal);
    } catch {
      console.error("Message delivery was not confirmed; not retried.");
    }
  }
}
