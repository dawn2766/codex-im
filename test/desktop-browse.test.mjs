import test from "node:test";
import assert from "node:assert/strict";
import { createPicker } from "../plugins/codex-im/desktop/browse.mjs";

test("Windows pickers show a topmost owner and preserve Unicode paths", async () => {
  const path = "C:\\测试 项目\\资料";
  const scripts = [];
  const pick = createPicker({
    platform: "win32",
    async run(_exe, args, options) {
      scripts.push(args.at(-1));
      assert.equal(options.encoding, "utf8");
      assert.ok(options.timeout > 0 && options.timeout <= 120_000);
      return { stdout: path + "\r\n" };
    },
  });
  for (const kind of ["workspace", "exports", "codex"])
    assert.deepEqual(await pick({ kind }), { path });
  const [workspace, exports, codex] = scripts;
  assert.equal(workspace, exports);
  assert.notEqual(workspace, codex);
  for (const code of [workspace, codex])
    assert.match(
      code,
      /TopMost = \$true.*\$owner\.Show\(\).*ShowDialog\(\$owner\)/s,
    );
});

test("cancel, disconnect and shutdown release the active Windows picker", async () => {
  const shutdown = new AbortController();
  const tab = new AbortController();
  const pick = createPicker({
    platform: "win32",
    signal: shutdown.signal,
    run: (_exe, _args, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      ),
  });
  const workspace = { kind: "workspace" };
  const first = pick(workspace, tab.signal);
  await assert.rejects(pick({ kind: "exports" }), /Picker active/);
  tab.abort();
  await assert.rejects(first, { name: "AbortError" });
  const next = pick(workspace, new AbortController().signal);
  shutdown.abort();
  await assert.rejects(next, { name: "AbortError" });
  await assert.rejects(pick(workspace), { name: "AbortError" });
});

test("timeouts and launch failures allow manual entry and an immediate retry", async () => {
  const errors = [
    Object.assign(Error("private"), { killed: true }),
    Error("private"),
  ];
  const pick = createPicker({
    platform: "win32",
    async run() {
      if (errors.length) throw errors.shift();
      return { stdout: "" };
    },
  });
  const workspace = { kind: "workspace" };
  await assert.rejects(pick(workspace), { publicMessage: /timed out/ });
  await assert.rejects(pick(workspace), { publicMessage: /unavailable/ });
  assert.deepEqual(await pick(workspace), { path: "" });
});
