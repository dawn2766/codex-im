// Real local app-server, disposable Codex profile, synthetic Responses API.
// No IM provider, external model request or shell commands. The mock invokes
// only the fixture's explicit IM handlers, directly or through Code Mode.
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { groupFile } from "../plugins/codex-im/src/group-files.mjs";
import {
  Codex,
  GroupCodex,
  listModels,
} from "../plugins/codex-im/src/codex.mjs";

// Some app-server builds inline namespaces in developer messages.
function exposedTools(request) {
  const declared = [
    ...(request.tools ?? []),
    ...request.input.flatMap((i) => i.tools ?? []),
  ];
  return declared.flatMap((t) => t.tools ?? [t]);
}
// In Code Mode the private tool declarations appear in functions.exec.
function codeModeTools(request) {
  const names = new Set();
  for (const tool of exposedTools(request)) {
    if (tool.name !== "exec") continue;
    for (const [, name] of tool.description.matchAll(
      /declare const tools:\s*\{\s*(im_\w+|group_files)\(/g,
    ))
      names.add(name);
  }
  return names;
}
const requests = [];
// Each run below supplies the exact provider actions to take. A tool call
// always gets a unique ID, including duplicate mutations in the same turn.
let plan = [];
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const chunk of req.setEncoding("utf8")) body += chunk;
  requests.push(JSON.parse(body));
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (type, data) =>
    res.write(
      "event: " +
        type +
        "\ndata: " +
        JSON.stringify({ type, ...data }) +
        "\n\n",
    );
  const last = requests.at(-1).input.at(-1);
  const call =
    plan.shift() ??
    (last?.role === "user" && last.content?.at(-1)?.text === "Use group_files"
      ? [
          "group_files",
          {
            action: "write",
            path: "note.txt",
            text: "saved by the isolated model",
          },
        ]
      : null);
  const useCode = call && codeModeTools(requests.at(-1)).has(call[0]);
  const item = call
    ? {
        id: "fc_" + requests.length,
        call_id: "call_" + requests.length,
        ...(useCode
          ? {
              type: "custom_tool_call",
              name: "exec",
              input:
                "text(await tools." +
                call[0] +
                "(" +
                JSON.stringify(call[1]) +
                "))",
            }
          : {
              type: "function_call",
              name: call[0],
              arguments: JSON.stringify(call[1]),
            }),
        status: "completed",
      }
    : {
        id: "msg_" + requests.length,
        type: "message",
        role: "assistant",
        status: "completed",
        phase: "final_answer",
        content: [{ type: "output_text", text: "OK" }],
      };
  const id = "resp_" + requests.length;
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

async function scriptedTurn(client, id, text, options, calls, attachments) {
  assert.equal(plan.length, 0);
  plan = calls.slice();
  const from = requests.length;
  let thread = id;
  const answer = await client.run(
    id,
    text,
    (next) => {
      assert.equal(
        thread,
        undefined,
        "A resumed conversation must keep its original ID",
      );
      thread = next;
    },
    undefined,
    options,
    attachments,
  );
  assert.ok(thread);
  assert.equal(
    plan.length,
    0,
    "The provider did not receive every tool request",
  );
  assert.equal(requests.length, from + calls.length + 1);
  const first = requests[from];
  const names = exposedTools(first).map((t) => t.name);
  const registered = codeModeTools(first);
  for (const name of names)
    if (/^im_|^group_files$/.test(name)) registered.add(name);
  const reports = calls.map(([name], index) => {
    const callId = "call_" + (from + index + 1);
    const output = requests[from + index + 1].input.find(
      (i) =>
        ["function_call_output", "custom_tool_call_output"].includes(i.type) &&
        i.call_id === callId,
    );
    assert.ok(output, "Missing app-server tool result for " + name);
    return JSON.stringify(output.output);
  });
  return {
    thread,
    answer,
    names,
    registered: [...registered].sort(),
    reports,
    first,
  };
}

async function checkIMTools(cfg, legacyThread) {
  const privateTools = ["im_schedule", "im_send_file", "im_status"];
  const groupTools = ["group_files", "im_schedule", "im_status"];
  const reminder = {
    action: "create",
    kind: "remind",
    when: "10m",
    text: "休息",
  };
  const update = { action: "update", id: "123456", when: "30m" };
  const receipt = "已添加提醒 123456 · 休息";
  const codeReceipt = "已添加提醒 123456 · 提交代码";
  const revised = "已更新提醒 123456 · 30 分钟后休息";
  const actions = [];
  const schedule = async (args) => {
    actions.push(args);
    return args.action === "list"
      ? "当前提醒 123456"
      : args.action === "update"
        ? revised
        : args.text === "提交代码"
          ? codeReceipt
          : receipt;
  };
  const files = [];
  const options = {
    schedule,
    imStatus: async () => "私聊状态样例",
    sendFile: async (file) => {
      files.push(file);
      return "文件已模拟发送";
    },
  };
  const client = new Codex(
    { ...cfg, imTools: true, permission: "read-only" },
    { turnMs: 15000 },
  );
  try {
    // The old thread was created with no IM tool definitions. The isolated
    // helper must not expose history or replace the user's thread binding.
    const codeReminder = {
      ...reminder,
      text: "提交代码",
      when: "tomorrow 09:00",
    };
    const legacy = await scriptedTurn(
      client,
      legacyThread,
      "明早九点提醒我提交代码",
      options,
      [["im_schedule", codeReminder]],
    );
    assert.equal(legacy.answer, codeReceipt);
    assert.deepEqual(actions, [codeReminder]);
    assert.deepEqual(legacy.names.sort(), privateTools);
    assert.doesNotMatch(
      JSON.stringify(legacy.first.input),
      /OWNER_ONLY|Question 0/,
    );
    const original = await scriptedTurn(
      client,
      legacyThread,
      "如何实现提醒我功能？",
      options,
      [],
    );
    assert.match(JSON.stringify(original.first.input), /Question 0/);
    assert.doesNotMatch(
      JSON.stringify(original.first.input),
      /明早九点提醒我提交代码/,
    );
    await client.forget(legacyThread);

    // Attachments must not authorize an IM action, even in a new DM thread.
    const attachment = await scriptedTurn(
      client,
      undefined,
      "总结附件",
      options,
      [["im_send_file", { path: "blocked.txt" }]],
      [{ kind: "document", name: "memo.txt", text: "sample text" }],
    );
    assert.deepEqual(files, []);
    assert.deepEqual(attachment.registered, privateTools);
    assert.match(
      JSON.stringify(attachment.first.input),
      /IM tools are unavailable/,
    );

    // A normal private turn keeps native tools. The original mutation receipt
    // must win over the model's synthetic final answer ("OK").
    const first = await scriptedTurn(
      client,
      attachment.thread,
      "查看当前状态，十分钟后提醒我休息",
      options,
      [
        ["im_status", {}],
        ["im_schedule", reminder],
        ["im_schedule", reminder],
      ],
    );
    assert.deepEqual(first.registered, privateTools);
    assert.ok(
      first.names.some((name) => /shell|^exec$|exec_command/.test(name)),
    );
    assert.match(first.reports[0], /私聊状态样例/);
    assert.match(first.reports[1], /已添加提醒 123456/);
    assert.equal(first.answer, receipt);
    assert.deepEqual(
      actions,
      [codeReminder, reminder],
      "Duplicate submission in one turn",
    );
    const next = await scriptedTurn(
      client,
      first.thread,
      "把刚才的提醒推迟到三十分钟后",
      { ...options, imStatus: async () => "续聊状态样例" },
      [
        ["im_status", {}],
        ["im_schedule", { action: "list" }],
        ["im_schedule", update],
      ],
    );
    assert.deepEqual(next.registered, privateTools);
    assert.match(next.reports[0], /续聊状态样例/);
    assert.match(next.reports[1], /当前提醒 123456/);
    assert.deepEqual(actions.slice(2), [{ action: "list" }, update]);
    assert.equal(next.answer, revised);
    const quote = await scriptedTurn(
      client,
      first.thread,
      "分析引用",
      { ...options, referenceOnly: true },
      [],
    );
    const history = JSON.stringify(quote.first.input);
    assert.match(
      history.slice(history.lastIndexOf("把刚才的提醒推迟")),
      /IM tools are unavailable/,
    );

    // Keep the same client and its registration marker, but force a fresh
    // app-server process to recover this thread and its dynamic tools.
    client.close();
    const resumed = await scriptedTurn(
      client,
      first.thread,
      "查看我之前设置的提醒",
      { ...options, imStatus: async () => "重连状态样例" },
      [
        ["im_status", {}],
        ["im_schedule", { action: "list" }],
      ],
    );
    assert.deepEqual(resumed.registered, privateTools);
    assert.match(JSON.stringify(resumed.first.input), /把刚才的提醒推迟/);
    assert.match(resumed.reports[0], /重连状态样例/);
    assert.match(resumed.reports[1], /当前提醒 123456/);
    assert.deepEqual(actions.slice(4), [{ action: "list" }]);

    const file = await scriptedTurn(
      client,
      first.thread,
      "把 note.txt 发给我",
      options,
      [
        ["im_send_file", { path: "note.txt" }],
        ["im_schedule", reminder],
      ],
    );
    assert.match(file.reports[0], /文件已模拟发送/);
    assert.match(file.reports[1], /未执行/);
    assert.match(file.answer, /^文件已模拟发送\n.*未执行/);
    assert.deepEqual(files, ["note.txt"]);
    const blocked = await scriptedTurn(
      client,
      first.thread,
      "当前未启用文件发送",
      { schedule, imStatus: options.imStatus },
      [["im_send_file", { path: "blocked.txt" }]],
    );
    assert.doesNotMatch(blocked.reports[0], /文件已模拟发送/);
    assert.deepEqual(files, ["note.txt"], "An earlier turn's callback leaked");
    await client.forget(first.thread);
  } finally {
    client.close();
  }

  const group = new GroupCodex(
    { ...cfg, groupPermission: "workspace-write" },
    { turnMs: 15000 },
  );
  try {
    const read = { action: "read", path: "group.txt" };
    const reads = [];
    const shared = {
      schedule,
      imStatus: async () => "群聊状态样例",
      groupFile: async (args) => {
        reads.push(args);
        return "本群文件内容";
      },
    };
    // An isolated group's first turn can include a snapshot outside its cwd.
    // Verify actual bytes reaching the local provider. Allow group file reads
    // during media/quote analysis without allowing any mutations.
    const png = path.join(process.env.CODEX_HOME, "sample.png");
    await writeFile(
      png,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    const media = await scriptedTurn(
      group,
      undefined,
      "解释图片和说明",
      shared,
      [
        ["im_schedule", reminder],
        ["group_files", { action: "list" }],
        ["group_files", { action: "write", path: "blocked", text: "no" }],
      ],
      [
        { kind: "image", path: png, name: "chart.png" },
        { kind: "document", name: "note.txt", text: "attachment-text" },
      ],
    );
    const content = media.first.input.findLast(
      (i) => i.role === "user",
    ).content;
    assert.match(
      JSON.stringify(media.first.input),
      /only group_files list and read/,
    );
    assert.match(JSON.stringify(content), /attachment-text/);
    assert.match(
      content.find((p) => p.type === "input_image")?.image_url ?? "",
      /^data:image\/.+;base64,.+/,
    );
    assert.equal(media.answer, "OK");
    assert.deepEqual(reads, [{ action: "list" }]);
    assert.equal(actions.length, 5);
    await scriptedTurn(
      group,
      media.thread,
      "总结引用",
      { ...shared, referenceOnly: true },
      [
        ["group_files", read],
        ["group_files", { action: "write", path: "blocked", text: "no" }],
      ],
    );
    assert.deepEqual(reads, [{ action: "list" }, read]);
    const first = await scriptedTurn(
      group,
      media.thread,
      "查看群状态和文件",
      shared,
      [
        ["im_status", {}],
        ["group_files", read],
      ],
    );
    assert.deepEqual(first.names.sort(), groupTools);
    assert.match(first.reports[0], /群聊状态样例/);
    assert.match(first.reports[1], /本群文件内容/);
    assert.deepEqual(reads, [{ action: "list" }, read, read]);
    const next = await scriptedTurn(
      group,
      first.thread,
      "十分钟后提醒我休息",
      shared,
      [["im_schedule", reminder]],
    );
    assert.deepEqual(next.names.sort(), groupTools);
    assert.equal(next.answer, receipt);
    assert.deepEqual(actions.slice(5), [reminder]);
    assert.doesNotMatch(
      JSON.stringify(next.first.input),
      /私聊状态样例|OWNER_ONLY/,
    );
    await group.forget(first.thread);
  } finally {
    group.close();
  }
}

const dir = await mkdtemp(path.join(tmpdir(), "codex-im-engine-"));
const original = process.cwd();
try {
  const workspace = path.join(dir, "empty");
  await mkdir(workspace);
  process.chdir(workspace);
  process.env.CODEX_HOME = dir;
  delete process.env.OPENAI_API_KEY;
  delete process.env.CODEX_API_KEY;
  // The test provider and all dynamic tool outputs are local fixtures.
  process.env.NO_PROXY = "127.0.0.1,localhost";
  process.env.no_proxy = process.env.NO_PROXY;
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
  let legacyThread;
  for (const engine of [GroupCodex, Codex]) {
    const group = engine === GroupCodex;
    const client = new engine(
      {
        ...cfg,
        model: model.id,
        effort: "high",
        prompt: "OWNER_ONLY",
        permission: "danger-full-access",
      },
      { turnMs: 10000 },
    );
    let thread;
    try {
      // Scope checks to the latest user message. Earlier messages stay in
      // the thread history even after the owner clears the active preference.
      const cases = group
        ? [undefined, "GROUP_ONLY", "GROUP_ONLY_UPDATE\nline 2", ""]
        : [undefined, "OWNER_ONLY_UPDATE\nline 2", "", undefined];
      for (const [index, prompt] of cases.entries()) {
        const question = "Question " + index;
        const answer = await client.run(
          thread,
          question,
          (id) => {
            assert.equal(thread, undefined);
            thread = id;
          },
          undefined,
          group
            ? { prompt: "OWNER_ONLY_OVERLAY", groupPrompt: prompt }
            : { prompt, groupPrompt: "GROUP_ONLY" },
        );
        assert.equal(answer, "OK");
        const request = requests.at(-1);
        assert.equal(request.model, model.id);
        assert.equal(request.reasoning?.effort, "high");
        const latest = request.input.filter((i) => i.role === "user").at(-1);
        assert.equal(latest.content.at(-1).text, question);
        const active = group ? prompt : (prompt ?? "OWNER_ONLY");
        assert.equal(latest.content.length, active ? 2 : 1);
        if (active)
          assert.ok(latest.content[0].text.includes(JSON.stringify(active)));
        for (const item of request.input) {
          if (group || item.role !== "user")
            assert.doesNotMatch(JSON.stringify(item), /OWNER_ONLY/);
          if (!group || item.role !== "user")
            assert.doesNotMatch(JSON.stringify(item), /GROUP_ONLY/);
        }
        if (group) assert.deepEqual(exposedTools(request), []);
      }
      if (!group) legacyThread = thread;
      await client.forget(thread);
    } finally {
      client.close();
    }
  }
  assert.equal(requests.length, 8);
  for (const mode of ["workspace-write", "read-only", "danger-full-access"]) {
    const opts = {
      ...cfg,
      model: model.id,
      groupPermission: mode,
      qq: { appId: "bot", owner: "fixture", groupPermission: mode },
    };
    const client = new GroupCodex(opts, { turnMs: 10000 });
    try {
      const from = requests.length;
      const ans = await client.run(
        undefined,
        mode === "workspace-write" ? "Use group_files" : "Check tools",
        () => {},
        undefined,
        {
          groupPrompt: "GROUP_MODE_" + mode,
          groupFile: (args) => groupFile(opts, "fixture", args),
        },
      );
      assert.equal(ans, "OK");
      assert.ok(
        JSON.stringify(requests[from].input).includes("GROUP_MODE_" + mode),
      );
      const tools = exposedTools(requests[from]);
      if (mode === "danger-full-access")
        assert.ok(
          tools.some((t) => /shell|^exec$|exec_command/.test(t.name)),
          JSON.stringify(tools.map((t) => t.name)),
        );
      else {
        assert.deepEqual(
          tools.map((t) => t.name),
          ["group_files"],
        );

        if (mode === "workspace-write") {
          assert.equal(requests.length, from + 2);
          const report = requests
            .at(-1)
            .input.find((t) => t.type === "function_call_output");
          assert.match(JSON.stringify(report), /saved/);
          assert.equal(
            await groupFile(opts, "fixture", {
              action: "read",
              path: "note.txt",
            }),
            "saved by the isolated model",
          );
        } else assert.doesNotMatch(JSON.stringify(tools[0]), /"write"/);
      }
    } finally {
      client.close();
    }
  }
  await checkIMTools({ ...cfg, model: model.id, effort: "high" }, legacyThread);
  console.log(
    "PASS: local app-server model selection, identity overrides, isolated group images and files, native permissions, legacy and resumed conversations, scoped IM tools and authoritative scheduling receipts.",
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
