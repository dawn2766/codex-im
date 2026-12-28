// Real local app-server, disposable Codex profile, synthetic Responses API.
// No IM provider, external model request, or commands returned by the mock.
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
const requests = [];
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
  const ask =
    last?.role === "user" && last.content?.at(-1)?.text === "Use group_files";
  const item = ask
    ? {
        id: "fc_1",
        type: "function_call",
        name: "group_files",
        call_id: "call_1",
        arguments: JSON.stringify({
          action: "write",
          path: "note.txt",
          text: "saved by the isolated model",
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

const dir = await mkdtemp(path.join(tmpdir(), "codex-im-engine-"));
const original = process.cwd();
try {
  const workspace = path.join(dir, "empty");
  await mkdir(workspace);
  process.chdir(workspace);
  process.env.CODEX_HOME = dir;
  delete process.env.OPENAI_API_KEY;
  delete process.env.CODEX_API_KEY;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await writeFile(
    path.join(dir, "config.toml"),
    [
      'model_provider="fixture"',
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
        ? [undefined, "OWNER_ONLY_OVERLAY"]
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
          { prompt },
        );
        assert.equal(answer, "OK");
        const request = requests.at(-1);
        assert.equal(request.model, model.id);
        assert.equal(request.reasoning?.effort, "high");
        const latest = request.input.filter((i) => i.role === "user").at(-1);
        assert.equal(latest.content.at(-1).text, question);
        const active = group ? "" : (prompt ?? "OWNER_ONLY");
        assert.equal(latest.content.length, active ? 2 : 1);
        if (active)
          assert.ok(latest.content[0].text.includes(JSON.stringify(active)));
        for (const item of request.input) {
          if (group || item.role !== "user")
            assert.doesNotMatch(JSON.stringify(item), /OWNER_ONLY/);
        }
        if (group) assert.deepEqual(exposedTools(request), []);
      }
      await client.forget(thread);
    } finally {
      client.close();
    }
  }
  assert.equal(requests.length, 6);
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
          groupFile: (args) => groupFile(opts, "fixture", args),
        },
      );
      assert.equal(ans, "OK");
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
  console.log(
    "PASS: local app-server model picker, isolated group text, real file tool call, read-only and full-access tool selection, and 4 private turns with user-scoped identity, change, clear and restore.",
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
