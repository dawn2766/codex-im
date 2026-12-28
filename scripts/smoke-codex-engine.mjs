// Real local app-server, disposable Codex profile, synthetic Responses API.
// No IM provider, external model request, or commands returned by the mock.
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import {
  Codex,
  GroupCodex,
  listModels,
} from "../plugins/codex-im/src/codex.mjs";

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
  const item = {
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
      for (const question of ["First message", "Another message"]) {
        const answer = await client.run(thread, question, (id) => {
          assert.equal(thread, undefined);
          thread = id;
        });
        assert.equal(answer, "OK");
        const request = requests.at(-1);
        assert.equal(request.model, model.id);
        assert.equal(request.reasoning?.effort, "high");
        const input = JSON.stringify(request.input);
        assert.ok(input.includes(question));
        assert.equal(input.includes("OWNER_ONLY"), !group);
        if (group) assert.deepEqual(request.tools ?? [], []);
      }
      await client.forget(thread);
    } finally {
      client.close();
    }
  }
  assert.equal(requests.length, 4);
  console.log(
    "PASS: local app-server model picker, 2 isolated group turns without tools and 2 private turns with local identity.",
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
