import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  config,
  defaults,
  credential,
  save,
  saveCredential,
  readJSON,
  acquire,
} from "../plugins/codex-im/src/config.mjs";
import {
  runSetup,
  detectCodex,
  persistSetup,
  persistPairing,
} from "../plugins/codex-im/src/setup.mjs";

const fakeConfig = () => ({
  workspace: "",
  codexPath: "",
  qq: { appId: "", owner: "", threadId: "" },
  weixin: { threadId: "" },
});
function harness({
  prev = fakeConfig(),
  answers = [],
  bound = false,
  overrides = {},
} = {}) {
  const logs = [],
    locks = [],
    writes = [],
    qr = [];
  const ui = {
    print: (m) => logs.push(m),
    qr: (u) => qr.push(u),
    ask: async (q, o) => {
      logs.push(q);
      if (!answers.length) throw Error("Unexpected prompt: " + q);
      const a = answers.shift();
      if (Array.isArray(a)) {
        assert.match(q, a[0]);
        if (a[2]) assert.equal(o?.secret, true);
        return a[1];
      }
      return a;
    },
  };
  const ops = {
    read: async () => prev,
    lock: async (c) => {
      locks.push(c);
      return async () => {
        locks.push("released");
      };
    },
    paired: async () => bound,
    detect: async () => "/opt/bin/codex",
    dir: async (p) => {
      if (!p.startsWith("/project") && !p.startsWith("/out"))
        throw Error("not a test root");
      return p;
    },
    persist: async (x) => writes.push(x),
    ...overrides,
  };
  return {
    ui,
    ops,
    logs,
    locks,
    writes,
    qr,
    run: async () => {
      const r = await runSetup({ ui, ops, cwd: "/project/current" });
      assert.deepEqual(answers, []);
      return r;
    },
  };
}
test("quick WeChat setup: scan once, local PIN hidden, no default file sending or listener autostart", async () => {
  const h = harness({
    answers: ["1", "/project/sample", "", "1", [/验证数字/, "8743", true], ""],
    overrides: {
      weixin: async ({ qrDisplay, readPin }) => {
        qrDisplay("https://provider.invalid/fixture");
        assert.equal(await readPin(), "8743");
        return { owner: "fixture", token: "private-fixture" };
      },
    },
  });
  assert.deepEqual(await h.run(), { channel: "weixin", startListener: false });
  assert.deepEqual(h.qr, ["https://provider.invalid/fixture"]);
  assert.deepEqual(h.locks, ["weixin", "released"]);
  const { next, auth } = h.writes[0];
  assert.equal(next.workspace, "/project/sample");
  assert.equal(next.weixin.permission, "read-only");
  assert.equal(next.weixin.prompt, "");
  assert.equal(next.filesEnabled, false);
  assert.equal(auth.owner, "fixture");
  assert.ok(!h.logs.join("").includes("private-fixture"));
  assert.ok(!h.logs.join("").includes("8743"));
});
test("QQ official scanner with verified owner skips nonce; explicit consent to save account, write and file roots", async () => {
  const h = harness({
    answers: [
      "2",
      "",
      "y",
      "2",
      [/身份提示词/, "  Help with code  "],
      [/QQ 群聊身份/, "  Team helper  "],
      "2",
      "/out/reports",
      "1",
      [/本人/, "y"],
      "y",
    ],
    overrides: {
      qqQR: async ({ onQR }) => {
        onQR("https://official.invalid/fake");
        return {
          appId: "test-app",
          secret: "demo-not-real",
          owner: "verified",
        };
      },
      qqOwner: () => assert.fail("should not request nonce"),
    },
  });
  assert.deepEqual(await h.run(), { channel: "qq", startListener: true });
  const { next, auth } = h.writes[0];
  assert.deepEqual(
    [
      next.qq.owner,
      next.qq.permission,
      next.qq.prompt,
      next.fileRoot,
      next.filesEnabled,
    ],
    ["verified", "workspace-write", "Help with code", "/out/reports", true],
  );
  assert.equal(auth.secret, "demo-not-real");
  assert.equal(next.qq.groupPrompt, "Team helper");
  assert.doesNotMatch(h.logs.join(""), /Team helper/);
  assert.ok(!h.logs.join("").includes("demo-not-real"));
});
test("QR failure requires explicit manual fallback; unknown owner must prove DM possession", async () => {
  const h = harness({
    answers: [
      "2",
      "",
      "",
      "1",
      "1",
      "y",
      "app",
      [/AppSecret/, "manually-entered-fake", true],
      "",
    ],
    overrides: {
      qqQR: async () => {
        throw Error("NEVER_LEAK_FIXTURE");
      },
      qqOwner: async (id, secret) => {
        assert.equal(id, "app");
        assert.equal(secret, "manually-entered-fake");
        return "bound-user";
      },
    },
  });
  await h.run();
  assert.equal(h.writes[0].next.qq.owner, "bound-user");
  assert.ok(!h.logs.join("").includes("NEVER_LEAK_FIXTURE"));
  assert.ok(!h.logs.join("").includes("manually-entered-fake"));
});
test("previous binding and unknown settings survive; permission changes do not require re-pairing; file permission stays off", async () => {
  const prev = {
    ...fakeConfig(),
    unrelated: { x: 1 },
    workspace: "/project/current",
    qq: {
      appId: "old",
      owner: "old-owner",
      allowApprovals: true,
      custom: "keep",
      threadId: "thread",
    },
  };
  const h = harness({
    prev,
    bound: true,
    answers: ["2", "", "y", "1", "Review carefully", "", "1", "", ""],
    overrides: { qqQR: () => assert.fail(), qqOwner: () => assert.fail() },
  });
  await h.run();
  const { next, auth } = h.writes[0];
  assert.equal(auth, undefined);
  assert.deepEqual(next.unrelated, prev.unrelated);
  assert.equal(next.qq.custom, "keep");
  assert.equal(next.qq.threadId, "thread");
  assert.equal(next.qq.owner, "old-owner");
  assert.equal(next.qq.allowApprovals, true);
  assert.match(h.logs.join("\n"), /已开启私聊审批/);
  assert.equal(next.qq.prompt, "Review carefully");
  assert.equal(prev.qq.prompt, undefined);
  assert.doesNotMatch(h.logs.join("\n"), /Review carefully/);
});
test("wizard keeps or removes the private prompt on request, without printing it", async () => {
  for (const answer of ["", "-"]) {
    const prev = fakeConfig();
    prev.weixin.prompt = "private local instructions";
    prev.weixin.groupPrompt = "group instructions";
    const h = harness({
      prev,
      bound: true,
      answers: ["1", "", "y", "1", answer, answer, "1", "", ""],
    });
    await h.run();
    assert.equal(
      h.writes[0].next.weixin.prompt,
      answer === "-" ? "" : prev.weixin.prompt,
    );
    assert.equal(
      h.writes[0].next.weixin.groupPrompt,
      answer === "-" ? "" : prev.weixin.groupPrompt,
    );
    assert.doesNotMatch(
      h.logs.join("\n"),
      /private local instructions|group instructions/,
    );
  }
});
test("aborted replacement does not persist an identity, secret or permission change", async () => {
  const h = harness({
    bound: true,
    answers: ["2", "", "", "1", "y", "1", ""],
    overrides: {
      qqQR: async () => ({ appId: "app", secret: "secret", owner: "other" }),
    },
  });
  await assert.rejects(h.run(), { name: "AbortError" });
  assert.equal(h.writes.length, 0);
  assert.deepEqual(h.locks, ["qq", "released"]);
});
test("send-only file setup demands an explicit valid export directory; no listener is proposed", async () => {
  const h = harness({
    answers: ["1", "-", "", "2", "/", "/out", ""],
    bound: true,
    overrides: { detect: () => assert.fail() },
  });
  assert.deepEqual(await h.run(), { channel: "weixin", startListener: false });
  assert.equal(h.writes[0].next.workspace, "");
  assert.equal(h.writes[0].next.fileRoot, "/out");
});
test("Windows discovery prefers a working explicit binary; ignores GUI, .cmd shims, relative PATH entries", async () => {
  const cli = "C:\\Program Files\\Codex\\resources\\codex.exe";
  assert.equal(
    await detectCodex(cli, {
      platform: "win32",
      canRun: async (p) => p === cli,
      windowsRunning: () => assert.fail(),
    }),
    cli,
  );
  let queried = false;
  assert.equal(
    await detectCodex("C:\\Apps\\Codex.cmd", {
      platform: "win32",
      env: { PATH: ".;relative;C:\\bin" },
      canRun: async (s) => s === cli,
      windowsRunning: async () => {
        queried = true;
        return ["C:\\Apps\\CodexGUI.exe", cli];
      },
    }),
    cli,
  );
  assert.ok(queried);
});
test("integration: real config + fixture credential in private test home; no provider calls, listener, or preexisting secret access", async (t) => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "codex-im-setup-test-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const prefix = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = path.join(tmp, "config");
  t.after(() => {
    if (prefix === undefined) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = prefix;
  });
  const folder = path.join(tmp, "work");
  await mkdir(folder);
  const answers = ["1", folder, "", "1", ""];
  const ui = {
    print() {},
    qr() {},
    ask: async () => {
      if (!answers.length) throw Error("unexpected");
      return answers.shift();
    },
  };
  await runSetup({
    ui,
    ops: {
      detect: async () => process.execPath,
      weixin: async () => ({
        token: "fake-setup",
        owner: "owner",
        base: "https://unused.invalid",
        bot: "bot",
      }),
    },
  });
  const saved = await config();
  assert.equal(
    saved.workspace,
    await (await import("node:fs/promises")).realpath(folder),
  );
  assert.equal(saved.weixin.prompt, "");
  assert.equal(saved.filesEnabled, false);
  assert.equal((await credential("weixin")).token, "fake-setup");
});

test("stale wizard cannot overwrite newer settings; credential rollback preserves the prior owner on failed commit", async (t) => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "codex-im-setup-rollback-")),
    oldHome = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = tmp;
  const unlock = await acquire("weixin");
  t.after(async () => {
    try {
      await unlock();
    } finally {
      if (oldHome === undefined) delete process.env.CODEX_IM_HOME;
      else process.env.CODEX_IM_HOME = oldHome;
      await rm(tmp, { recursive: true, force: true });
    }
  });
  const prior = {
    ...defaults,
    workspace: "/fixture/only",
    qq: { ...defaults.qq, allowApprovals: true },
    weixin: { ...defaults.weixin, allowApprovals: true },
  };
  await save("config.json", prior);
  await saveCredential("weixin", { owner: "prior", token: "fixture-old" });
  await assert.rejects(
    persistSetup({
      prior: {},
      next: prior,
      channel: "weixin",
      auth: { owner: "other" },
    }),
    /其他进程/,
  );
  await save("weixin.state.json", { cursor: "old" });
  // Non-serializable fixture intentionally fails the second half of the write.
  await assert.rejects(
    persistPairing({
      prior,
      next: { ...prior, invalid: 1n },
      channel: "weixin",
      auth: { owner: "changed", token: "fixture-new" },
    }),
    TypeError,
  );
  assert.equal((await credential("weixin")).owner, "prior");
  assert.deepEqual(await config(), prior);
  assert.deepEqual(await readJSON("weixin.state.json"), { cursor: "old" });
  await save("qq.state.json", { recentGroups: [{ id: "old-group" }] });
  await persistPairing({
    prior,
    next: prior,
    channel: "qq",
    auth: { secret: "fixture" },
  });
  assert.equal(await readJSON("qq.state.json", null), null);
  assert.equal((await config()).qq.allowApprovals, false);
  assert.equal((await config()).weixin.allowApprovals, true);
});
test("default setup is stopped before any provider call while either listener holds its lock", async (t) => {
  const previous = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = await mkdtemp(
    path.join(os.tmpdir(), "codex-im-setup-lock-"),
  );
  const tmp = process.env.CODEX_IM_HOME;
  t.after(() => rm(tmp, { recursive: true, force: true }));
  t.after(() =>
    previous == null
      ? delete process.env.CODEX_IM_HOME
      : (process.env.CODEX_IM_HOME = previous),
  );
  const unlock = await acquire("weixin");
  try {
    await assert.rejects(
      runSetup({
        ui: {
          ask: async () => "2",
          print() {},
          qr() {
            assert.fail("no provider call");
          },
        },
      }),
      /Listener already running/,
    );
    const released = await acquire("qq");
    await released();
  } finally {
    await unlock();
  }
});
