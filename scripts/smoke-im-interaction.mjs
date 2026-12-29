// Real Codex app-server and IM adapters. The model is a loopback Responses
// fixture, provider HTTP is intercepted, and all files live in a fresh profile.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Bridge } from "../plugins/codex-im/src/bridge.mjs";
import { listenOwner } from "../plugins/codex-im/src/owner-request.mjs";
import { Codex, listModels } from "../plugins/codex-im/src/codex.mjs";
import { qqChannel } from "../plugins/codex-im/src/qq.mjs";
import { weixinChannel } from "../plugins/codex-im/src/weixin.mjs";

// Ask a question, decline a command and approve only a disposable patch.
// Exercise both ordinary tool calls and clients that use Code Mode.
function toolCall(request, name, args) {
  const tools = [
    ...(request.tools ?? []),
    ...request.input.flatMap((i) => i.tools ?? []),
  ].flatMap((t) => t.tools ?? [t]);
  const code = tools.find((t) => t.name === "exec");
  if (code?.description.includes("tools: { " + name + "("))
    return {
      type: "custom_tool_call",
      name: "exec",
      input: "text(await tools." + name + "(" + JSON.stringify(args) + "))",
    };
  if (tools.some((t) => t.name === name && t.type === "custom"))
    return { type: "custom_tool_call", name, input: args };
  return { type: "function_call", name, arguments: JSON.stringify(args) };
}

const calls = [
  [
    "request_user_input",
    {
      questions: [
        {
          id: "format",
          header: "Format",
          question: "Which output format?",
          options: [
            { label: "JSON", description: "Structured output" },
            { label: "Markdown", description: "Readable text" },
          ],
        },
      ],
    },
  ],
  [
    "exec_command",
    {
      cmd:
        process.platform === "win32"
          ? "Write-Output IM_DENY_ONLY"
          : "printf IM_DENY_ONLY",
      justification: "Check a one-time command denial.",
      sandbox_permissions: "require_escalated",
    },
  ],
  [
    "apply_patch",
    "*** Begin Patch\n*** Add File: approved.txt\n+IM_APPROVED\n*** End Patch",
  ],
  [
    "request_user_input_async",
    {
      questions: [
        { title: "Which audience?", options: ["Readers", "Editors"] },
      ],
    },
  ],
];
const requests = [];
let inFlight;
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const part of req.setEncoding("utf8")) body += part;
  const input = JSON.parse(body);
  const index = requests.push(input) - 1;
  // Keep this response in flight until the real app-server accepts the
  // owner's answer. In the late-answer case the model finishes first.
  if (inFlight && index === inFlight.index) {
    inFlight.started.resolve();
    await inFlight.resume.promise;
  }
  const call = calls[index];
  const item = call
    ? {
        id: "fc_" + index,
        call_id: "call_" + index,
        ...toolCall(input, ...call),
        status: "completed",
      }
    : {
        id: "msg_" + index,
        type: "message",
        role: "assistant",
        phase: "final_answer",
        status: "completed",
        content: [
          {
            type: "output_text",
            text: index === calls.length ? "IM_WAITING" : "IM_DONE",
          },
        ],
      };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (type, data) =>
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const id = "resp_" + index;
  send("response.created", { response: { id } });
  send("response.output_item.added", { output_index: 0, item });
  send("response.output_item.done", { output_index: 0, item });
  send("response.completed", {
    response: {
      id,
      status: "completed",
      output: [item],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    },
  });
  res.end();
});

function adapter(name, sent) {
  const owner = name + "-owner";
  const fetcher = async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith("/app/getAppAccessToken"))
      return Response.json({ access_token: "fixture", expires_in: 900 });
    if (url.endsWith("/getconfig"))
      return Response.json({ ret: 0, typing_ticket: "fixture" });
    if (url.endsWith("/sendtyping")) return Response.json({ ret: 0 });
    if (name === "qq") {
      assert.ok(url.endsWith("/users/" + owner + "/messages"));
      if (body.msg_type !== 6)
        sent.push({
          text: body.content ?? body.markdown.content,
          context: body.msg_id,
          sequence: body.msg_seq,
        });
      return Response.json({ id: "fixture" });
    }
    assert.ok(url.endsWith("/sendmessage"));
    assert.equal(body.msg.to_user_id, owner);
    sent.push({
      text: body.msg.item_list[0].text_item.text,
      context: body.msg.context_token,
    });
    return Response.json({ ret: 0 });
  };
  return name === "qq"
    ? qqChannel({ owner, appId: "bot" }, { secret: "fixture", fetcher })
    : weixinChannel({ owner, bot: "bot", token: "fixture" }, { fetcher });
}

function checkApprovalCard({ text }) {
  assert.match(text, /同意/);
  assert.match(text, /拒绝/);
  assert.doesNotMatch(text, /(?:同意|approve)\s*\d{6}/iu);
}

// Exercise the real stdio tool and local IPC with the same private bridge.
async function desktop(name, bridge, sent, send, signal) {
  const stop = await listenOwner(
    name,
    (q, caller) => bridge.requestOwner(q, caller),
    signal,
  );
  const cli = fileURLToPath(
    new URL("../plugins/codex-im/src/cli.mjs", import.meta.url),
  );
  const client = spawn(process.execPath, [cli, "mcp"], { windowsHide: true });
  const replies = createInterface({ input: client.stdout });
  const deadline = AbortSignal.timeout(20000);
  try {
    for (const kind of ["question", "confirm"]) {
      const text = "DESKTOP_" + kind;
      const response = once(replies, "line", { signal: deadline });
      client.stdin.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: kind,
          method: "tools/call",
          params: {
            name: "ask_owner",
            arguments: { channel: name, kind, text },
          },
        }) + "\n",
      );
      const prompt = async () => {
        while (!bridge.interactions?.pending)
          await sleep(20, undefined, { signal: deadline });
        return sent.at(-1);
      };
      const card = await Promise.race([prompt(), response.then(() => null)]);
      assert.ok(card?.text.includes(text), "Desktop prompt missing");
      if (name === "qq") assert.equal(card.context, undefined);
      else
        assert.equal(
          card.context,
          kind === "question" ? "async-answer" : "desktop-question",
        );
      if (kind === "confirm") {
        checkApprovalCard(card);
        const pending = bridge.interactions.pending;
        await send("desktop-plain", "yes");
        assert.equal(bridge.interactions?.pending, pending);
      }
      const reply =
        kind === "question" ? "研发组" : name === "qq" ? "同意" : "aPpRoVe";
      await send("desktop-" + kind, reply);
      const [line] = await response;
      const { id, result } = JSON.parse(line);
      assert.equal(id, kind);
      assert.deepEqual(
        JSON.parse(result.content[0].text),
        kind === "question"
          ? { status: "answered", answer: "研发组" }
          : { status: "approved" },
      );
    }
  } finally {
    client.stdin.end();
    replies.close();
    client.kill();
    await stop();
  }
}

async function conversation(name, cfg, early) {
  const workspace = path.join(
    cfg.workspace,
    name + (early ? "-early" : "-late"),
  );
  await mkdir(workspace);
  const sent = [];
  const service = adapter(name, sent);
  const controller = new AbortController();
  const store = {
    data: { identity: service.identity, seen: [] },
    async update(patch) {
      Object.assign(
        this.data,
        typeof patch === "function" ? patch(this.data) : patch,
      );
    },
  };
  const codex = new Codex(
    { ...cfg, workspace, imTools: true, permission: "read-only" },
    { turnMs: 20000 },
  );
  const bridge = new Bridge({
    workspace,
    service,
    store,
    codex,
    signal: controller.signal,
    permission: "read-only",
    verifyConfig: async () => true,
  });
  const send = (id, text, extra = {}) =>
    bridge.accept({ sender: service.owner, id, reply: id, text, ...extra });
  const receive = async (pattern) => {
    while (!sent.some((m) => pattern.test(m.text)) && bridge.busy)
      await sleep(20);
    const message = sent.find((m) => pattern.test(m.text));
    assert.ok(
      message,
      `${name}: no prompt for ${pattern} in ${JSON.stringify(sent)}`,
    );
    return message;
  };
  requests.length = 0;
  const hold = (index) => ({
    index,
    started: Promise.withResolvers(),
    resume: Promise.withResolvers(),
  });
  inFlight = early ? hold(calls.length) : null;
  try {
    const rpc = await codex.connect();
    if (early) {
      const request = rpc.request.bind(rpc);
      rpc.request = async (method, ...args) => {
        const result = await request(method, ...args);
        if (method === "turn/steer") inFlight.resume.resolve();
        return result;
      };
    }
    const completed = Promise.withResolvers();
    const turns = [];
    rpc.on("event", (event) => {
      if (event.method === "turn/completed") {
        turns.push(event.params);
        completed.resolve();
      }
    });
    const originalPrompt = "Run the private interaction check.";
    await send("start", originalPrompt);
    const task = bridge.active;
    const question = await receive(/Which output format/);
    assert.match(question.text, /Markdown/);
    assert.match(question.text, /直接回复选项序号/);
    assert.equal(question.context, "start");
    await send("quoted-answer", "2", { quote: "copied text" });
    await send("inspect", "查看请求");
    assert.equal(sent.at(-1).text, question.text, "Question was lost");
    assert.equal(sent.at(-1).context, "inspect");
    assert.equal(requests.length, 1);
    await send("answer", name === "qq" ? "2" : "自定义格式");
    const command = await receive(/IM_DENY_ONLY/);
    checkApprovalCard(command);
    assert.equal(command.context, "answer");
    const pendingCommand = bridge.interactions.pending;
    assert.ok(pendingCommand);
    await send("plain", "yes");
    await send("old-number", "同意123456");
    await send("old-number-en", "Approve 123456");
    assert.equal(bridge.interactions?.pending, pendingCommand);
    await send("inspect-command", "查看请求");
    assert.equal(sent.at(-1).text, command.text);
    assert.equal(requests.length, 2);
    const deny = early ? "dEnY" : "拒绝";
    await send("deny", deny);
    const file = await receive(/approved\.txt/);
    checkApprovalCard(file);
    assert.equal(file.context, "deny");
    assert.match(file.text, /IM_APPROVED/);
    const pendingFile = bridge.interactions.pending;
    assert.ok(pendingFile);
    // A redelivered denial must not decide the next prompt.
    await send("deny", deny);
    await send("foreign", "Approve", { sender: "stranger" });
    await send("group", "Approve", { group: "group" });
    await send("quoted", "Approve", { quote: "copied text" });
    await send("stale", "同意", { receivedAt: Date.now() - 60_000 });
    assert.equal(bridge.interactions?.pending, pendingFile);
    await send("inspect-file", "查看请求");
    assert.equal(sent.at(-1).text, file.text);
    assert.ok(!sent.some((m) => ["foreign", "group"].includes(m.context)));
    const target = path.join(workspace, "approved.txt");
    await assert.rejects(readFile(target), { code: "ENOENT" });
    assert.equal(requests.length, 3);
    const approve = early ? "同意" : "APPROVE";
    await send("approve", approve);
    // The asynchronous prompt can outlive the underlying Codex turn.
    // A late reply must continue the same thread without replaying work.
    const asyncQuestion = await receive(/Which audience/);
    assert.match(asyncQuestion.text, /直接回复选项序号/);
    const pendingQuestion = bridge.interactions.pending;
    await send("approve", approve);
    assert.equal(bridge.interactions?.pending, pendingQuestion);
    await Promise.race([
      early ? inFlight.started.promise : completed.promise,
      task,
    ]);
    assert.equal(requests.length, 5);
    assert.equal(turns.length, early ? 0 : 1);
    await send("async-answer", "2");
    await task;
    assert.equal(requests.length, 6);
    assert.equal(turns.length, early ? 1 : 2);
    if (!early) {
      assert.equal(turns[1].threadId, turns[0].threadId);
      assert.notEqual(turns[1].turn.id, turns[0].turn.id);
    }
    const report = (i) =>
      JSON.stringify(
        requests[i + 1].input.find(
          (x) => x.call_id === "call_" + i && x.type.endsWith("_output"),
        )?.output,
      );
    assert.match(report(0), name === "qq" ? /Markdown/ : /自定义格式/);
    assert.match(report(1), /rejected by user|declined/i);
    assert.equal((await readFile(target, "utf8")).trim(), "IM_APPROVED");
    const followup = requests.at(-1).input.filter((i) => i.role === "user");
    assert.match(JSON.stringify(followup.at(-1)), /Editors/);
    // app-server versions can prepend an environment_context user item.
    // The original task should appear once and before the late answer.
    assert.equal(
      followup
        .slice(0, -1)
        .filter((i) => i.content.some((c) => c.text === originalPrompt)).length,
      1,
    );
    assert.equal(sent.filter((m) => m.text.includes("IM_DONE")).length, 1);
    assert.equal(sent.at(-1).text, "IM_DONE");
    assert.equal(sent.at(-1).context, "async-answer");
    assert.equal(bridge.permission, "read-only");
    assert.ok(sent.every((m) => store.data.seen.includes(m.context)));
    if (name === "qq") {
      const ids = sent.map((m) => m.context + ":" + m.sequence);
      assert.equal(new Set(ids).size, ids.length, "QQ reply sequence reused");
    }
    if (!early) await desktop(name, bridge, sent, send, controller.signal);
    else {
      // A normal DM can steer a running task before Codex asks anything.
      inFlight = hold(requests.length);
      await send("draft", "Draft a report.");
      const drafting = bridge.active;
      await Promise.race([inFlight.started.promise, drafting]);
      assert.ok(bridge.interactions?.steer);
      await send("addition", "Add a budget column.");
      await drafting;
      assert.equal(turns.length, 2);
      const additions = requests
        .at(-1)
        .input.filter(
          (i) =>
            i.role === "user" &&
            i.content.some((c) => c.text === "Add a budget column."),
        );
      assert.equal(additions.length, 1);
      assert.equal(sent.at(-1).text, "IM_DONE");
    }
  } finally {
    inFlight?.resume.resolve();
    controller.abort();
    codex.close();
    await bridge.active;
    service.typing.close();
  }
}

const original = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "codex-im-interaction-"));
try {
  const workspace = path.join(dir, "workspace");
  await mkdir(workspace);
  process.chdir(workspace);
  process.env.CODEX_HOME = dir;
  process.env.CODEX_IM_HOME = path.join(dir, "im-profile");
  delete process.env.CODEX_IM_QQ_SECRET;
  delete process.env.OPENAI_API_KEY;
  delete process.env.CODEX_API_KEY;
  process.env.NO_PROXY = process.env.no_proxy = "127.0.0.1,localhost";
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await writeFile(
    path.join(dir, "config.toml"),
    [
      'model_provider="fixture"',
      "analytics.enabled=false",
      "check_for_update_on_startup=false",
      "[model_providers.fixture]",
      'name="fixture"',
      'base_url="http://127.0.0.1:' + server.address().port + '/v1"',
      'wire_api="responses"',
    ].join("\n"),
  );
  const cfg = { workspace, codexPath: process.argv[2] };
  const models = await listModels(cfg);
  const model = models.find((m) => m.efforts.includes("high"));
  assert.ok(model, "A local model supporting high reasoning is required");
  for (const name of ["qq", "weixin"])
    for (const early of [true, false])
      await conversation(name, { ...cfg, model: model.id }, early);
  console.log(
    "PASS: real app-server with QQ and WeChat fixtures, blocking answers, live steering, late answers, denied commands, one-time file approvals, rejected stray replies and desktop ask_owner via stdio.",
  );
} finally {
  server.close();
  process.chdir(original);
  await rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 150,
  });
}
