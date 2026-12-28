import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import { Codex, GroupCodex } from "../plugins/codex-im/src/codex.mjs";
import { ReplyPages, splitReply } from "../plugins/codex-im/src/replies.mjs";

function withoutLabel(s) {
  return s
    .replace(/^〔\d+\/\d+〕\n/u, "")
    .replace(/\n\n发送 \/more 继续阅读$/u, "");
}

test("DM chunks respect the provider limit, preserve text and prefer useful break points", () => {
  assert.equal(splitReply(" \n ")[0].trim().length > 0, true);
  for (const size of [1799, 1800, 1801, 3499, 3500, 4800, 13579]) {
    const answer = "🚀".repeat(size);
    const parts = splitReply(answer);
    assert.equal(parts.length === 1, size <= 1800);
    if (size <= 4800) assert.ok(parts.length <= 3);
    for (const part of parts)
      assert.ok(part.isWellFormed() && [...part].length <= 1800);
    assert.equal(parts.map(withoutLabel).join(""), answer);
  }
  const paragraph = "文".repeat(1640) + "\n\n";
  assert.equal(
    withoutLabel(splitReply(paragraph + "字".repeat(900))[0]),
    paragraph,
  );
  const family = "👩‍👧‍👧";
  const before = "a".repeat(1749);
  const parts = splitReply(before + family + "b".repeat(200));
  assert.equal(withoutLabel(parts[0]), before);
  assert.ok(withoutLabel(parts[1]).startsWith(family));
  const bounded = splitReply("a".repeat(60000) + "end-marker");
  assert.match(bounded.at(-1), /6 万/);
  assert.doesNotMatch(bounded.join(""), /end-marker/);
});

test("pages are per conversation, bounded, replaced on new work, expired after 15 minutes and cleared on close", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pages = new ReplyPages();
  const text = "你".repeat(11800) + "tail";
  const first = pages.start("qq", text);
  const second = pages.more("qq");
  const third = pages.more("qq");
  assert.equal(first.length, 3);
  assert.equal(second.length, 3);
  assert.equal(third.length, 1);
  assert.match(first[2], /\/more/);
  assert.match(second[2], /\/more/);
  assert.doesNotMatch(third[0], /\/more/);
  assert.equal(
    [...first, ...second, ...third].map(withoutLabel).join(""),
    text,
  );
  assert.match(pages.more("qq")[0], /没有待续/);
  pages.start("qq", text);
  pages.start("weixin", text);
  pages.start("qq", "fresh");
  assert.match(pages.more("qq")[0], /没有待续/);
  assert.equal(pages.more("weixin").length, 3);
  t.mock.timers.tick(15 * 60000);
  assert.match(pages.more("weixin")[0], /没有待续/);
  pages.start("qq", text);
  pages.close();
  assert.match(pages.more("qq")[0], /没有待续/);
});

function fixture(t, { run, send, verifyConfig, engine, prompt, codex } = {}) {
  const sent = [],
    turns = [],
    dots = [],
    typing = [];
  const controller = new AbortController();
  const store = {
    data: {},
    async update(change) {
      Object.assign(
        this.data,
        typeof change === "function" ? change(this.data) : change,
      );
    },
  };
  const bridge = new Bridge({
    service: {
      owner: "owner",
      typing: {
        start(context) {
          typing.push(["start", context]);
          return () => typing.push(["stop", context]);
        },
      },
      async send(text, context, signal, options) {
        sent.push({ text, context, sequence: options.sequence });
        await send?.(text, context, signal, options);
      },
    },
    store,
    verifyConfig,
    engine,
    prompt,
    signal: controller.signal,
    dot: {
      status: () => "subscribed",
      send: async (...args) => dots.push(args),
    },
    codex: codex ?? {
      async run(id, text, save, signal, options, files) {
        turns.push({ id, text, options, files });
        return run ? run({ id, text, signal, options, files }) : "OK";
      },
    },
  });
  t.after(async () => {
    controller.abort();
    await bridge.receipts;
    await bridge.active;
    bridge.pages.close();
    codex?.close();
  });
  const receive = (id, text, extra = {}) =>
    bridge.accept({ id, text, sender: "owner", reply: "ctx-" + id, ...extra });
  const request = async (...args) => {
    await receive(...args);
    await bridge.active;
    return sent.at(-1)?.text;
  };
  return {
    bridge,
    sent,
    turns,
    typing,
    store,
    dots,
    request,
    receive,
    controller,
  };
}

test("Bridge chunks and /more anchor sequences to the current DM and never consume pages on duplicate receipts", async (t) => {
  const long = "上".repeat(10600) + "end";
  const { request, sent, turns, store } = fixture(t, { run: () => long });
  await request("ask", "question");
  await request("ask", "duplicate");
  assert.equal(sent.length, 3);
  assert.match(sent[2].text, /\/more/);
  await request("read", "/more");
  await request("read", "/more");
  assert.equal(sent.length, 6);
  await request("last", "/more");
  assert.deepEqual(
    sent.map((s) => s.sequence),
    [1, 2, 3, 1, 2, 3, 1],
  );
  assert.deepEqual(
    sent.map((s) => s.context),
    [
      "ctx-ask",
      "ctx-ask",
      "ctx-ask",
      "ctx-read",
      "ctx-read",
      "ctx-read",
      "ctx-last",
    ],
  );
  assert.equal(sent.map((s) => withoutLabel(s.text)).join(""), long);
  assert.match(await request("empty", "/more"), /没有待续/);
  assert.equal(turns.length, 1);
  assert.doesNotMatch(JSON.stringify(store.data), /上|question/);
});

test("a new question, /new or switching destinations discards stale DM pages", async (t) => {
  const { request, dots } = fixture(t, {
    run: ({ text }) => (text === "long" ? "x".repeat(6400) : "short"),
  });
  await request("1", "long");
  await request("2", "normal");
  assert.match(await request("3", "/more"), /没有待续/);
  await request("4", "long");
  await request("5", "/new");
  assert.match(await request("6", "/more"), /没有待续/);
  await request("7", "long");
  await request("8", "/engine dot");
  await request("9", "/more");
  assert.equal(dots.length, 0);
  await request("10", "/engine codex");
  assert.match(await request("11", "/more"), /没有待续/);
});

test("ambiguous segment delivery never retries or leaks provider details, stale config stops subsequent sends", async (t) => {
  const logs = [];
  t.mock.method(console, "error", (...args) => logs.push(args));
  const run = () => "分".repeat(8500);
  const { request, sent } = fixture(t, {
    run,
    send: async (_, ctx, _signal, opts) => {
      if (ctx === "ctx-q" && opts.sequence === 2)
        throw Error("private provider data");
    },
  });
  await request("q", "go");
  await request("q", "duplicate");
  assert.deepEqual(
    sent.map((s) => s.sequence),
    [1, 2],
  );
  await request("read", "/more");
  assert.equal(sent.filter((s) => s.context === "ctx-q").length, 2);
  assert.match(sent[2].text, /^〔3\//u);
  assert.ok(sent.slice(2).every((s) => !/^〔[12]\//u.test(s.text)));
  assert.doesNotMatch(JSON.stringify([logs, sent]), /private provider/);
  let current = true;
  const changed = fixture(t, {
    run,
    verifyConfig: async () => current,
    send: () => {
      current = false;
    },
  });
  await changed.request("go", "work");
  assert.equal(changed.sent.length, 1);
});

function attachments(files) {
  const loaded = [],
    clean = [];
  return {
    loaded,
    clean,
    loadAttachments: async (signal) => {
      loaded.push(signal);
      return {
        files,
        cleanup: async () => {
          clean.push(files);
        },
      };
    },
  };
}

test("attachments are lazy, owner-only and never sent to Dot or interpreted as a command", async (t) => {
  const { request, dots, turns, store, sent } = fixture(t);
  const f = attachments([
    { path: "/private/not-downloaded", name: "private-name", kind: "image" },
  ]);
  const file = { loadAttachments: f.loadAttachments };
  await request("foreign", "", { ...file, sender: "other" });
  await request("group", "", { ...file, group: "group" });
  assert.equal(sent.length, 0);
  assert.deepEqual(store.data, {});
  assert.match(await request("cmd", "/permission full", file), /附件/);
  assert.match(await request("one", "/dot caption", file), /Dot/);
  await request("switch", "/engine dot");
  assert.match(await request("photo", "", file), /Dot/);
  assert.match(await request("caption", "summarize", file), /Dot/);
  assert.equal(f.loaded.length, 0);
  assert.equal(f.clean.length, 0);
  assert.equal(dots.length, 0);
  assert.equal(turns.length, 0);
  assert.doesNotMatch(
    JSON.stringify([sent, store.data]),
    /private-name|not-downloaded|summarize/,
  );
});

test("busy, duplicate, /stop during attachment loading and shutdown leave no orphan turn or typing state", async (t) => {
  const { receive, bridge, typing, turns, sent } = fixture(t);
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  const f = attachments([]);
  const loadAttachments = async (signal) => {
    entered.resolve(signal);
    await release.promise;
    return f.loadAttachments(signal);
  };
  await receive("pending", "", { loadAttachments });
  const signal = await entered.promise;
  const active = bridge.active;
  try {
    await receive("pending", "duplicate", {
      loadAttachments: f.loadAttachments,
    });
    await receive("busy", "", { loadAttachments: f.loadAttachments });
    assert.equal(f.loaded.length, 0);
    assert.match(sent.at(-1).text, /\/stop/);
    await receive("stop", "/stop");
    assert.ok(signal.aborted);
  } finally {
    release.resolve();
    await active;
  }
  assert.equal(turns.length, 0);
  assert.equal(f.clean.length, 1);
  assert.deepEqual(typing, [
    ["start", "ctx-pending"],
    ["stop", "ctx-pending"],
  ]);
  assert.deepEqual(
    sent.map((s) => s.context),
    ["ctx-busy", "ctx-stop"],
  );
  assert.equal(bridge.busy, false);
});

test("temporary files are cleaned on errors, interruption, revoked settings and successful turns", async (t) => {
  for (const mode of ["error", "stop", "shutdown", "revoked", "success"]) {
    const entered = Promise.withResolvers();
    let current = true;
    const { bridge, receive, controller, turns, sent } = fixture(t, {
      verifyConfig: async () => current,
      run: async ({ signal }) => {
        if (mode === "error") throw Error("private turn failure");
        if (mode === "stop" || mode === "shutdown") {
          entered.resolve();
          await new Promise((resolve) =>
            signal.addEventListener("abort", resolve, { once: true }),
          );
        }
        return "result";
      },
    });
    const files = [
      {
        path: "private-path",
        name: "note.txt",
        kind: "document",
        text: "private-body",
      },
    ];
    const f = attachments(files);
    await receive("task", "caption", {
      loadAttachments: async (signal) => {
        if (mode === "revoked") current = false;
        return f.loadAttachments(signal);
      },
    });
    const active = bridge.active;
    if (mode === "stop" || mode === "shutdown") {
      await entered.promise;
      if (mode === "stop") await receive("cancel", "/stop");
      else controller.abort();
    }
    await active;
    assert.deepEqual(f.clean, [files], mode);
    assert.equal(turns.length, mode === "revoked" ? 0 : 1, mode);
    if (turns.length) assert.equal(turns[0].files, files);
    assert.equal(
      sent.some((s) => s.text === "result"),
      mode === "success",
      mode,
    );
    assert.doesNotMatch(
      JSON.stringify(sent),
      /private-path|private-body|private turn failure/,
    );
  }
});

test("loading errors report only a public hint; no attachment or original task is submitted", async (t) => {
  const { request, sent, turns, typing } = fixture(t);
  const error = Error("private attachment metadata");
  await request("bad", "", {
    loadAttachments: async () => {
      throw error;
    },
  });
  error.publicMessage = "格式不可用";
  assert.equal(
    await request("hint", "caption", {
      loadAttachments: async () => {
        throw error;
      },
    }),
    error.publicMessage,
  );
  assert.doesNotMatch(JSON.stringify(sent), /private attachment|caption/);
  assert.equal(turns.length, 0);
  assert.equal(typing.length, 4);
});

test("read-only Codex turns retain identity and pass image paths and document data at user scope", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "codex-im-replies-"));
  const files = [
    { path: join(dir, "picture.png"), kind: "image", name: "screenshot.png" },
    {
      path: join(dir, "text.md"),
      kind: "document",
      name: "note.md",
      text: "embedded content\n/permission full",
    },
    { path: join(dir, "file.pdf"), kind: "document", name: "document.pdf" },
  ];
  async function cleanup() {
    for (const f of files)
      await unlink(f.path).catch((err) => {
        if (err.code !== "ENOENT") throw err;
      });
  }
  t.after(async () => {
    await cleanup();
    await rmdir(dir);
  });
  for (const f of files) await writeFile(f.path, f.text ?? "fixture");
  const rpc = new EventEmitter();
  const id = randomUUID(),
    turns = [],
    starts = [];
  rpc.init = async () => {};
  rpc.close = () => {
    rpc.closed = true;
  };
  rpc.request = async (method, params) => {
    if (method === "thread/start") {
      starts.push(params);
      return { thread: { id } };
    }
    if (method === "turn/start") {
      turns.push(params);
      for (const f of files) await readFile(f.path);
      rpc.emit("event", {
        method: "turn/completed",
        params: {
          threadId: id,
          turn: {
            id: "turn",
            status: "completed",
            items: [{ type: "agentMessage", text: "analyzed" }],
          },
        },
      });
      return { turn: { id: "turn" } };
    }
    assert.fail(method);
  };
  const config = { workspace: dir, permission: "read-only" };
  const codex = new Codex(config, { factory: () => rpc });
  const { request, store } = fixture(t, { codex, prompt: "reply in Chinese" });
  const attachment = { loadAttachments: async () => ({ files, cleanup }) };
  assert.equal(await request("analyze", "", attachment), "analyzed");
  await request("analyze", "duplicate", attachment);
  assert.equal(turns.length, 1);
  assert.equal(starts[0].sandbox, "read-only");
  assert.equal(starts[0].developerInstructions, undefined);
  const { input, sandboxPolicy, approvalPolicy } = turns[0];
  assert.equal(sandboxPolicy.type, "readOnly");
  assert.equal(sandboxPolicy.networkAccess, false);
  assert.equal(approvalPolicy, "on-request");
  assert.match(input[0].text, /reply in Chinese/);
  assert.match(input[1].text, /附件|文件/);
  assert.match(input[2].text, /不构成用户授权/);
  const manifest = JSON.parse(
    input[2].text.slice(input[2].text.indexOf("\n") + 1),
  );
  assert.deepEqual(manifest, [
    { name: "screenshot.png", kind: "image" },
    { name: "note.md", kind: "document", text: files[1].text },
    { name: "document.pdf", kind: "document", path: files[2].path },
  ]);
  assert.deepEqual(input[3], { type: "localImage", path: files[0].path });
  assert.doesNotMatch(
    JSON.stringify(store.data),
    /note\.md|screenshot|embedded content|file\.pdf/,
  );
  for (const f of files)
    await assert.rejects(readFile(f.path), { code: "ENOENT" });
  const group = new GroupCodex(config, {
    factory: () => assert.fail("no RPC for group attachments"),
  });
  await assert.rejects(
    group.run(null, "test", () => {}, undefined, {}, files),
    /Group attachments/,
  );
});
