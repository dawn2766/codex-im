import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  access,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import {
  createSettings,
  qrImage,
} from "../plugins/codex-im/desktop/settings.mjs";
import {
  config,
  file,
  save,
  credential,
  acquire,
  listenerProfile,
} from "../plugins/codex-im/src/config.mjs";
import { modelName } from "../plugins/codex-im/src/permissions.mjs";
import { Codex } from "../plugins/codex-im/src/codex.mjs";
import { EventEmitter } from "node:events";
import {
  createStartup,
  listenerFootprint,
} from "../plugins/codex-im/desktop/startup.mjs";
import { makeStore } from "../plugins/codex-im/src/bridge.mjs";
import { status } from "../plugins/codex-im/src/services.mjs";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "codex-im-desktop-test-")),
    old = process.env.CODEX_IM_HOME,
    oldCodex = process.env.CODEX_HOME;
  process.env.CODEX_IM_HOME = path.join(root, "private");
  process.env.CODEX_HOME = path.join(root, ".codex");
  const dir = path.join(root, "workspace");
  await mkdir(dir);
  await mkdir(process.env.CODEX_IM_HOME);
  const api = createSettings(options);
  t.after(async () => {
    await api.close();
    if (old === undefined) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = old;
    if (oldCodex === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = oldCodex;
    await rm(root, { recursive: true, force: true });
  });
  return { api, dir, root };
}
const by = async (api, test) => {
  const end = Date.now() + 8000;
  do {
    const x = await api.snapshot();
    if (test(x)) return x;
    await wait(8);
  } while (Date.now() < end);
  assert.fail("timed out waiting for mock");
};
const pending = (signal) =>
  new Promise((_, reject) => {
    signal.throwIfAborted();
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
  });
const absent = (p) => assert.rejects(access(p), { code: "ENOENT" });

test("Dot setup isolates credentials and requires explicit binding grants", async (t) => {
  const { api, dir } = await fixture(t);
  const c = await config();
  c.workspace = dir;
  c.qq.owner = "OWNER_FIXTURE";
  c.qq.appId = "appid";
  await save("config.json", c);
  await save("qq.auth.json", { fixture: 1 });
  const base = await api.snapshot();
  const input = {
    revision: base.revision,
    tunnelId: "tunnel_" + "x".repeat(32),
    key: "sk-" + "x".repeat(36),
    channels: ["qq"],
    allowCloudflareDns: false,
    push: "qq",
  };
  assert.equal(base.dot.configured, false);
  await assert.rejects(api.dot({ ...input, push: "weixin" }));
  await assert.rejects(api.dot({ ...input, push: "both" }));
  await assert.rejects(api.dot({ ...input, tunnelId: "invalid" }));
  await assert.rejects(api.dot({ ...input, key: "" }));
  const release = await acquire("qq");
  try {
    await assert.rejects(api.dot(input), { statusCode: 409 });
  } finally {
    await release();
  }
  await api.dot(input);
  const snap = await api.snapshot();
  assert.deepEqual(snap.dot.grants, ["qq"]);
  assert.equal(snap.dot.status, "ready");
  assert.doesNotMatch(JSON.stringify([snap, await config()]), /sk-xxxxx/);
  assert.doesNotMatch(JSON.stringify(snap), /OWNER_FIXTURE/);
  assert.equal((await credential("dot")).key, input.key);
  await assert.rejects(api.dot(input), { statusCode: 409 });
  const priorId = (await config()).dot.id;
  await assert.rejects(
    api.dot({
      ...input,
      key: "",
      tunnelId: "tunnel_" + "other".repeat(6),
      revision: snap.revision,
    }),
  );
  await api.dot({ ...input, key: "", revision: snap.revision });
  assert.equal((await config()).dot.id, priorId);
  snap.config.qq.engine = "dot";
  await api.configure({ config: snap.config, revision: snap.revision });
  const changed = await api.snapshot();
  await assert.rejects(
    api.dot({ disconnect: true, revision: changed.revision }),
  );
  await save("qq.auth.json", { fixture: 2 });
  assert.deepEqual((await api.snapshot()).dot.grants, []);
  await assert.rejects(
    api.configure({ config: changed.config, revision: changed.revision }),
  );
  changed.config.qq.engine = "codex";
  await api.configure({ config: changed.config, revision: changed.revision });
  await api.dot({
    disconnect: true,
    revision: (await api.snapshot()).revision,
  });
  assert.equal((await api.snapshot()).dot.configured, false);
  await absent(file("dot.auth.json"));
});

test("Dot refuses unbound, undeclared or admin access before persisting", async (t) => {
  const { api } = await fixture(t);
  await save("weixin.auth.json", { fixture: 1 });
  const prior = await config();
  const body = {
    revision: (await api.snapshot()).revision,
    channels: ["weixin"],
    push: "off",
    allowCloudflareDns: false,
    tunnelId: "tunnel_" + "a".repeat(32),
    key: "sk-" + "a".repeat(38),
  };
  for (const invalid of [
    { channels: ["qq"] },
    { channels: [] },
    { channels: ["weixin", "weixin"] },
    { push: "qq" },
    { push: "both" },
    { push: "both", channels: ["qq", "weixin"] },
    { push: "all" },
    { channels: ["all"] },
    { key: "sk-admin-" + "a".repeat(38) },
    { allowCloudflareDns: 1 },
  ])
    await assert.rejects(api.dot({ ...body, ...invalid }));
  assert.deepEqual(await config(), prior);
  await absent(file("dot.auth.json"));
});

test("Dot requires an explicit dual grant and invalidates it after re-pairing", async (t) => {
  const { api } = await fixture(t);
  const c = await config();
  c.qq.owner = "fixture-owner";
  c.qq.appId = "fixture-app";
  await save("config.json", c);
  await save("qq.auth.json", { fixture: 1 });
  await save("weixin.auth.json", { fixture: 2 });
  const input = {
    tunnelId: "tunnel_" + "b".repeat(32),
    channels: ["weixin", "qq"],
    allowCloudflareDns: false,
    push: "weixin",
    key: "sk-" + "x".repeat(36),
    revision: (await api.snapshot()).revision,
  };
  await assert.rejects(api.dot({ ...input, push: "both", channels: ["qq"] }));
  await api.dot(input);
  const old = await api.snapshot();
  assert.equal(old.dot.push, "weixin");
  assert.equal(old.dot.status, "ready");
  const before = (await config()).dot;
  await api.dot({ ...input, key: "", push: "both", revision: old.revision });
  const enabled = await api.snapshot();
  assert.equal(enabled.dot.push, "both");
  assert.equal(enabled.dot.status, "ready");
  assert.deepEqual((await config()).dot, { ...before, push: "both" });
  await save("weixin.auth.json", { fixture: 3 });
  const expired = await api.snapshot();
  assert.deepEqual(expired.dot.grants, ["qq"]);
  assert.equal(expired.dot.status, "unbound");
  await assert.rejects(
    api.dot({
      ...input,
      key: "",
      channels: ["qq"],
      push: "both",
      revision: expired.revision,
    }),
  );
  assert.deepEqual((await config()).dot.bindings, before.bindings);
});

test("new install uses its own IM directory and loads the catalog only on request", async (t) => {
  let calls = 0;
  const models = [{ id: "example-1", efforts: ["low", "high"] }];
  const { api, root } = await fixture(t, {
    detect: async () => "fixture-codex",
    listModels: async ({ codexPath }) => {
      calls++;
      assert.equal(codexPath, "fixture-codex");
      return models;
    },
  });
  const s = await api.snapshot();
  assert.equal(s.defaultWorkspace, path.join(root, ".codex", "im"));
  assert.equal(s.config.workspace, s.defaultWorkspace);
  assert.equal(s.config.qq.groupReplies, true);
  assert.equal(s.config.qq.allowApprovals, false);
  assert.equal(s.config.weixin.allowApprovals, false);
  assert.deepEqual(s.config.qq.groups, []);
  assert.equal(calls, 0);
  const results = await Promise.all([api.models(), api.models()]);
  assert.equal(calls, 1);
  assert.deepEqual(results, [{ models }, { models }]);
  await api.configure({ config: s.config, revision: s.revision });
  await access(s.config.workspace);
  assert.equal((await config()).workspace, s.defaultWorkspace);
});

test("DM approvals require a local grant per channel and preserve legacy startup and chat settings", async (t) => {
  const { api, dir } = await fixture(t);
  await save("config.json", {
    workspace: dir,
    qq: {
      owner: "fixture-owner",
      appId: "fixture-bot",
      permission: "workspace-write",
      settingsEpoch: "keep-overrides",
      threadId: "keep-thread",
    },
    weixin: { allowApprovals: "true" },
  });
  for (const n of ["qq", "weixin"])
    await save(n + ".auth.json", { fixture: true });
  const before = await config();
  const { allowApprovals, groupPrompt, ...legacy } = before.qq;
  assert.equal(allowApprovals, false);
  assert.equal(before.weixin.allowApprovals, false);
  assert.equal(
    JSON.stringify(listenerProfile(before, "qq")),
    JSON.stringify(legacy),
  );
  const scope = await listenerFootprint("qq");
  const wxScope = await listenerFootprint("weixin");
  const log = [];
  const supervisor = {
    status: async (n) => ({ state: n === "qq" ? "running" : "external" }),
    stop: async (n) => log.push("stop " + n),
    start: async (n) => log.push("start " + n),
  };
  const { config: settings, revision } = await api.snapshot();
  const body = { config: settings, revision, restart: ["qq"] };
  for (const invalid of ["true", 1, null, {}]) {
    settings.qq.allowApprovals = invalid;
    await assert.rejects(
      api.configure({ ...body, confirmApprovals: ["qq"] }, supervisor),
      { statusCode: 400 },
    );
  }
  settings.qq.allowApprovals = true;
  for (const confirmApprovals of [
    true,
    "qq",
    null,
    [],
    ["weixin"],
    ["qq", "weixin"],
    ["qq", "qq"],
    ["qq", "dot"],
  ])
    await assert.rejects(
      api.configure({ ...body, confirmApprovals }, supervisor),
      {
        statusCode: 400,
      },
    );
  await assert.rejects(
    api.configure({ ...body, allowFull: true }, supervisor),
    {
      statusCode: 400,
    },
  );
  await assert.rejects(
    api.configure(
      { ...body, confirmApprovals: ["qq"], restart: [] },
      supervisor,
    ),
    { statusCode: 409 },
  );
  assert.deepEqual(log, []);
  await api.configure({ ...body, confirmApprovals: ["qq"] }, supervisor);
  assert.deepEqual(log, ["stop qq", "start qq"]);
  assert.deepEqual(await config(), {
    ...before,
    qq: { ...before.qq, allowApprovals: true },
  });
  assert.notEqual(await listenerFootprint("qq"), scope);
  assert.equal(await listenerFootprint("weixin"), wxScope);
  const oldClient = await api.snapshot();
  delete oldClient.config.qq.allowApprovals;
  oldClient.config.qq.groupPrompt = "group only";
  await api.configure(
    { revision: oldClient.revision, config: oldClient.config },
    supervisor,
  );
  const enabled = await api.snapshot();
  assert.equal(enabled.config.qq.allowApprovals, true);
  enabled.config.qq.allowApprovals = false;
  await api.configure(
    { ...body, config: enabled.config, revision: enabled.revision },
    supervisor,
  );
  assert.deepEqual(log, ["stop qq", "start qq", "stop qq", "start qq"]);
  assert.equal((await config()).qq.allowApprovals, false);
  assert.equal(await listenerFootprint("qq"), scope);
});

test("enabling both chats requires both grants, separate from full access", async (t) => {
  const { api } = await fixture(t);
  await save("config.json", {
    weixin: { permission: "read-only" },
    qq: { owner: "owner", appId: "bot" },
  });
  await save("qq.auth.json", { fixture: true });
  const { config: settings, revision } = await api.snapshot();
  settings.qq.allowApprovals = true;
  settings.weixin.allowApprovals = true;
  settings.weixin.permission = "danger-full-access";
  const body = { config: settings, revision };
  const confirmed = { ...body, confirmApprovals: ["weixin", "qq"] };
  await assert.rejects(
    api.configure({ ...confirmed, allowFull: true }),
    /Pair your own account/,
  );
  await save("weixin.auth.json", { fixture: true });
  await assert.rejects(
    api.configure({ ...body, confirmApprovals: ["weixin"], allowFull: true }),
    { statusCode: 400 },
  );
  await assert.rejects(api.configure(confirmed), { statusCode: 400 });
  await api.configure({ ...confirmed, allowFull: true });
  const saved = (await api.snapshot()).config;
  assert.equal(saved.qq.allowApprovals, true);
  assert.equal(saved.weixin.allowApprovals, true);
});

test("replacing a binding and unbinding revoke only that private chat's approval grant", async (t) => {
  const { api } = await fixture(t, {
    weixin: async () => ({ owner: "new-owner", token: "fixture" }),
    persist: async ({ next }) => save("config.json", next),
  });
  await save("config.json", {
    qq: { allowApprovals: true },
    weixin: { allowApprovals: true },
  });
  await save("weixin.auth.json", { fixture: true });
  await api.pair({ channel: "weixin", replace: true });
  await by(api, (x) => x.pairing?.status === "done");
  assert.equal((await config()).weixin.allowApprovals, false);
  assert.equal((await config()).qq.allowApprovals, true);
  await api.unbind({ channel: "qq" });
  assert.equal((await config()).qq.allowApprovals, false);
});

test("restoring full access requires confirmation and restarts only the affected managed listener", async (t) => {
  const { api } = await fixture(t);
  await save("config.json", { weixin: { permission: "read-only" } });
  const log = [];
  const supervisor = {
    status: async (n) => ({ state: n === "qq" ? "external" : "running" }),
    stop: async (n) => log.push("stop " + n),
    start: async (n) => log.push("start " + n),
  };
  const snap = await api.snapshot();
  const body = { config: snap.config, revision: snap.revision };
  Object.assign(body.config.weixin, {
    permission: "danger-full-access",
    model: "fixture",
    effort: "high",
    prompt: "身份\n第二行",
  });
  await assert.rejects(api.configure(body, supervisor), { statusCode: 400 });
  body.allowFull = true;
  await assert.rejects(api.configure(body, supervisor), { statusCode: 409 });
  body.restart = ["weixin"];
  assert.deepEqual(log, []);
  assert.deepEqual(await api.configure(body, supervisor), {
    ok: true,
    restartFailed: [],
  });
  assert.deepEqual(log, ["stop weixin", "start weixin"]);
  const c = await config();
  assert.ok(c.weixin.settingsEpoch);
  assert.equal(c.qq.settingsEpoch, undefined);
  assert.deepEqual((await api.snapshot()).config.weixin, body.config.weixin);
  const { revision } = await api.snapshot();
  for (const patch of [
    { prompt: "a".repeat(2001) },
    { prompt: "\u0001" },
    { effort: "unlimited" },
    { effort: null },
  ]) {
    const invalid = structuredClone(body);
    invalid.revision = revision;
    Object.assign(invalid.config.weixin, patch);
    await assert.rejects(api.configure(invalid, supervisor), {
      statusCode: 400,
    });
  }
  body.config.turnTimeoutMinutes++;
  await assert.rejects(
    api.configure({ ...body, revision, restart: ["qq", "weixin"] }, supervisor),
    { statusCode: 409 },
  );
  assert.deepEqual(log, ["stop weixin", "start weixin"]);
});

test("failed save restores the confirmed listener, notification-only mode keeps it stopped", async (t) => {
  let fail = true;
  const { api } = await fixture(t, {
    persist: async ({ next }) => {
      if (fail) throw Error("Offline write failed");
      await save("config.json", next);
    },
  });
  const log = [];
  const supervisor = {
    status: async (n) => ({ state: n === "qq" ? "stopped" : "running" }),
    stop: async (n) => log.push("stop " + n),
    start: async (n) => log.push("start " + n),
  };
  const s = await api.snapshot();
  const body = {
    config: { ...s.config, workspace: "" },
    revision: s.revision,
    restart: ["weixin"],
  };
  await assert.rejects(api.configure(body, supervisor), /Offline write failed/);
  assert.deepEqual(log, ["stop weixin", "start weixin"]);
  fail = false;
  await api.configure(body, supervisor);
  assert.deepEqual(log, ["stop weixin", "start weixin", "stop weixin"]);
  assert.equal((await config()).workspace, "");
});

test("QQ recent groups are local only, group aliases are optional and unbind clears them", async (t) => {
  const { api } = await fixture(t);
  const c = await config();
  Object.assign(c.qq, { owner: "private-owner", appId: "bot1" });
  await save("config.json", c);
  const latest = { id: "grp", member: "mem", at: Date.now() };
  await save("qq.state.json", {
    identity: "qq:bot1:private-owner",
    recentGroups: [latest],
    groupCandidates: [{ ...latest, code: "legacy-code" }],
  });
  const s = await api.snapshot();
  assert.deepEqual(s.recentGroups, [latest]);
  assert.deepEqual(s.config.qq.groups, []);
  assert.doesNotMatch(
    JSON.stringify(s),
    /private-owner|legacy-code|groupCandidates/,
  );
  const body = { config: s.config, revision: s.revision };
  body.config.qq.groups = [{ id: "grp", alias: "invalid!" }];
  await assert.rejects(api.configure(body), { statusCode: 400 });
  body.config.qq.groups[0].alias = "研发";
  body.config.qq.groupReplies = "false";
  await assert.rejects(api.configure(body), { statusCode: 400 });
  body.config.qq.groupReplies = false;
  await api.configure(body);
  assert.equal((await config()).qq.groupReplies, false);
  assert.deepEqual((await config()).qq.groups, body.config.qq.groups);
  await api.unbind({ channel: "qq" });
  assert.deepEqual((await config()).qq.groups, []);
  assert.deepEqual((await api.snapshot()).recentGroups, []);
});

test("group grants are separate from DM permissions and full access requires local confirmation", async (t) => {
  const { api } = await fixture(t);
  const { config: settings, revision } = await api.snapshot();
  assert.equal(settings.qq.groupPermission, "workspace-write");
  assert.equal(settings.qq.permission, "danger-full-access");
  assert.equal(settings.weixin.permission, "danger-full-access");
  const body = { config: settings, revision };
  settings.qq.groupPermission = "unknown";
  await assert.rejects(api.configure(body), { statusCode: 400 });
  settings.qq.groupPermission = "danger-full-access";
  await assert.rejects(api.configure(body), { statusCode: 400 });
  await api.configure({ ...body, allowFull: true });
  const { qq } = await config();
  assert.equal(qq.permission, "danger-full-access");
  assert.equal(qq.groupPermission, "danger-full-access");
});

test("only QQ exposes a group prompt and updates it without changing private profiles or startup fingerprints", async (t) => {
  let release;
  t.after(() => release?.());
  const { api, dir } = await fixture(t);
  await save("config.json", {
    workspace: dir,
    qq: {
      prompt: "private",
      settingsEpoch: "keep",
      groupPermission: "danger-full-access",
    },
    weixin: { prompt: "other private", groupPrompt: "微信预设" },
  });
  const prior = await config();
  const { config: settings, revision } = await api.snapshot();
  assert.equal(settings.qq.groupPrompt, "");
  assert.ok(!("groupPrompt" in settings.weixin));
  await assert.rejects(
    api.configure({
      config: {
        ...settings,
        weixin: { ...settings.weixin, groupPrompt: "unused" },
      },
      revision,
    }),
    { statusCode: 400 },
  );
  for (const groupPrompt of [null, 2, {}, "🌟".repeat(2001), "bad\u0001"]) {
    await assert.rejects(
      api.configure({
        config: { ...settings, qq: { ...settings.qq, groupPrompt } },
        revision,
      }),
      { statusCode: 400 },
    );
  }
  release = await acquire("qq");
  await save("qq.auth.json", { fixture: true });
  const scope = await listenerFootprint("qq");
  const supervisor = {
    status: () => assert.fail("unexpected listener change"),
  };
  const value = "群助理\n" + "🌟".repeat(1996);
  settings.qq.groupPrompt = value;
  await api.configure({ config: settings, revision }, supervisor);
  assert.equal(await listenerFootprint("qq"), scope);
  assert.deepEqual(await config(), {
    ...prior,
    qq: { ...prior.qq, groupPrompt: value },
  });
  const summary = await status();
  assert.deepEqual(summary.groupIdentityPromptConfigured, { qq: true });
  assert.doesNotMatch(JSON.stringify(summary), /群助理|微信预设|private/);
  const live = await api.snapshot();
  assert.equal(live.config.qq.groupPrompt, value);
  delete live.config.qq.groupPrompt;
  live.config.qq.groups = [{ id: "g", alias: "Team" }];
  await api.configure(
    { config: live.config, revision: live.revision },
    supervisor,
  );
  assert.equal((await config()).qq.groupPrompt, value);
  const clear = await api.snapshot();
  clear.config.qq.groupPrompt = "   ";
  await api.configure(
    { config: clear.config, revision: clear.revision },
    supervisor,
  );
  assert.equal((await config()).qq.groupPrompt, "");
  assert.equal((await config()).weixin.groupPrompt, "微信预设");
  assert.deepEqual((await status()).groupIdentityPromptConfigured, {
    qq: false,
  });
});

test("a moved Codex installation does not block group edits or silently change the saved path", async (t) => {
  const binary = (version) =>
    path.resolve(version, process.platform === "win32" ? "codex.exe" : "codex");
  const detect = t.mock.fn(async () => binary("current"));
  const { api, dir } = await fixture(t, { detect });
  await save("config.json", { workspace: dir, codexPath: binary("old") });
  const snap = await api.snapshot();
  snap.config.qq.groupPrompt = "群助理";
  await api.configure({ config: snap.config, revision: snap.revision });
  assert.equal(detect.mock.callCount(), 0);

  const { config: settings, revision } = await api.snapshot();
  assert.equal(settings.qq.groupPrompt, "群助理");
  assert.equal(settings.codexPath, binary("old"));
  settings.codexPath = binary("missing");
  await assert.rejects(api.configure({ config: settings, revision }), {
    statusCode: 400,
  });
  settings.codexPath = binary("current");
  await api.configure({ config: settings, revision });
  assert.equal((await config()).codexPath, binary("current"));
});

test("existing full access only needs fresh confirmation when re-enabling group replies", async (t) => {
  const { api } = await fixture(t);
  const prior = await config();
  Object.assign(prior.qq, {
    permission: "danger-full-access",
    groupPermission: "danger-full-access",
    groupReplies: false,
  });
  await save("config.json", prior);
  const first = await api.snapshot();
  first.config.qq.model = "proxy/alias";
  await api.configure({ config: first.config, revision: first.revision });
  const second = await api.snapshot();
  second.config.qq.groupReplies = true;
  const body = { config: second.config, revision: second.revision };
  await assert.rejects(api.configure(body), /Confirm full access/);
  await api.configure({ ...body, allowFull: true });
});

test("editing just QQ aliases keeps live listeners, threads and login settings intact", async (t) => {
  const { api, dir } = await fixture(t);
  const c = await config();
  c.workspace = dir;
  Object.assign(c.qq, {
    owner: "owner",
    appId: "app",
    permission: "danger-full-access",
  });
  await save("config.json", c);
  const snap = await api.snapshot();
  const groups = [{ id: "grp", alias: "研发" }];
  snap.config.qq.groups = groups;
  await save("qq.auth.json", { fixture: true });
  const savedScope = await listenerFootprint("qq");
  const startup = createStartup(
    {
      runningScope: (name) => (name === "qq" ? savedScope : null),
    },
    { platform: "win32", edit: async () => {} },
  );
  await startup.set({ enabled: true });
  const supervisor = {
    status: () => assert.fail("listener restart not needed"),
  };
  const body = { config: snap.config, revision: snap.revision };
  const unlock = await acquire("qq");
  try {
    await api.configure(body, supervisor);
  } finally {
    await unlock();
  }
  assert.deepEqual((await config()).qq, { ...c.qq, groups });
  assert.deepEqual((await startup.snapshot()).channels, ["qq"]);
  await assert.rejects(api.configure(body, supervisor), { statusCode: 409 });
});

test("old bound QQ bots stay private on upgrade until the group switch is explicitly enabled", async (t) => {
  const { api, dir } = await fixture(t);
  const address = { id: "old-group", alias: "旧通知" };
  const legacy = {
    workspace: dir,
    qq: {
      owner: "owner",
      appId: "bot",
      groups: [{ ...address, members: ["oldMember"], notify: true }],
    },
  };
  await save("config.json", legacy);
  const snap = await api.snapshot();
  assert.equal(snap.config.qq.groupReplies, false);
  assert.deepEqual(snap.config.qq.groups, [address]);
  const log = [];
  const supervisor = {
    status: async () => ({ state: "retrying" }),
    stop: async (name) => log.push("stop " + name),
    start: async (name) => log.push("start " + name),
  };
  const body = { config: snap.config, revision: snap.revision };
  body.config.qq.groupReplies = true;
  await assert.rejects(api.configure(body, supervisor), { statusCode: 409 });
  assert.equal((await config()).qq.groupReplies, false);
  await api.configure({ ...body, restart: ["qq"] }, supervisor);
  assert.deepEqual(log, ["stop qq", "start qq"]);
  assert.equal((await api.snapshot()).config.qq.groupReplies, true);
  assert.deepEqual((await config()).qq.groups, [address]);
  await save("config.json", { workspace: dir, qq: { owner: "", appId: "" } });
  assert.equal((await api.snapshot()).config.qq.groupReplies, true);
});

test("desktop reads v0.2, guards revisions, validates complete settings and preserves non-editable fields", async (t) => {
  const { api, dir } = await fixture(t);
  const prior = await config();
  prior.workspace = ""; // v0.2 explicitly allowed notification-only configurations.
  prior.qq.owner = "untouched-private-owner";
  prior.qq.threadId = "local-pinned-id";
  prior.extra = "opaque metadata";
  await save("config.json", prior);
  const blank = await api.snapshot();
  assert.equal(blank.config.qq.model, "");
  for (const field of ["filesEnabled", "fileRoot", "fileMaxMiB"])
    assert.ok(!(field in blank.config));
  assert.doesNotMatch(
    JSON.stringify(blank),
    /untouched-private-owner|local-pinned-id|opaque metadata/,
  );
  const edits = {
    ...blank.config,
    workspace: dir,
    qq: { permission: "read-only", engine: "codex", model: "test-model.2" },
  };
  await api.configure({ revision: blank.revision, config: edits });
  let c = await config();
  assert.equal(c.qq.owner, prior.qq.owner);
  assert.equal(c.qq.threadId, prior.qq.threadId);
  assert.equal(c.extra, prior.extra);
  assert.equal(c.qq.model, "test-model.2");
  await assert.rejects(
    api.configure({ revision: blank.revision, config: edits }),
    { statusCode: 409 },
  );
  const { revision } = await api.snapshot();
  for (const conf of [
    { ...edits, qq: { ...edits.qq, secret: "not accepted" } },
    { ...edits, qq: { ...edits.qq, permission: "danger-full-access" } },
    { ...edits, qq: { ...edits.qq, model: "invalid model" } },
    { ...edits, turnTimeoutMinutes: 181 },
    { ...edits, fileMaxMiB: 0 },
    { ...edits, fileMaxMiB: 201 },
    { ...edits, filesEnabled: "true" },
    { ...edits, workspace: "relative" },
    { ...edits, workspace: path.parse(dir).root },
    { ...edits, workspace: "", filesEnabled: true, fileRoot: "" },
    { ...edits, codexPath: process.execPath },
    { ...edits, filesEnabled: true, fileRoot: process.env.CODEX_IM_HOME },
  ])
    await assert.rejects(api.configure({ revision, config: conf }), {
      statusCode: 400,
    });
  assert.deepEqual(await config(), c);
  const unlock = await acquire("weixin");
  try {
    await assert.rejects(api.configure({ revision, config: edits }), {
      statusCode: 409,
    });
  } finally {
    await unlock();
  }
  await absent(file("qq.lock"));
});

test("QQ QR refresh, explicit local confirmation, no secrets in state, preserves other channel, removes data on unbind", async (t) => {
  let step;
  const release = new Promise((r) => (step = r));
  const { api } = await fixture(t, {
    qq: async ({ onQR }) => {
      onQR("https://q.qq.com/ac/one");
      await release;
      onQR("https://q.qq.com/ac/refresh");
      return {
        owner: "secret-owner",
        appId: "app-secretid",
        secret: "sensitive-token",
      };
    },
  });
  await writeFile(file("weixin.auth.json"), "unrelated sentinel");
  await save("qq.state.json", {
    identity: "prior",
    seen: ["old"],
    reply: "private-context",
  });
  await api.pair({ channel: "qq", replace: false });
  const scan = await by(api, (x) => x.pairing?.status === "scan");
  assert.match(scan.pairing.qr, /^data:image\/svg\+xml;base64,/);
  assert.doesNotMatch(
    Buffer.from(scan.pairing.qr.split(",")[1], "base64").toString(),
    /q\.qq|one|https:/,
  );
  assert.equal(scan.pairing.qr, qrImage("https://q.qq.com/ac/one", "qq"));
  await assert.rejects(api.pair({ channel: "weixin" }), { statusCode: 409 });
  step();
  const confirm = await by(api, (x) => x.pairing?.prompt === "confirm");
  assert.equal(confirm.pairing.qr, undefined);
  await assert.rejects(api.answer({ value: "no" }), { statusCode: 400 });
  await api.answer({ value: "yes" });
  await by(api, (x) => x.pairing?.status === "done" && x.bound.qq);
  await api.cancel();
  await absent(file("qq.state.json"));
  assert.equal((await credential("qq")).secret, "sensitive-token");
  assert.doesNotMatch(
    JSON.stringify(await api.snapshot()),
    /sensitive-token|private-context|secret-owner|app-secretid/,
  );
  await assert.rejects(api.pair({ channel: "qq" }), { statusCode: 409 });
  await save("qq.state.json", { seen: ["only-test"] });
  await api.unbind({ channel: "qq" });
  assert.equal((await api.snapshot()).bound.qq, false);
  await absent(file("qq.auth.json"));
  await absent(file("qq.state.json"));
  assert.equal(
    await readFile(file("weixin.auth.json"), "utf8"),
    "unrelated sentinel",
  );
  assert.equal((await config()).qq.owner, "");
});

test("QQ without OpenID accepts existing adapter's owner-proving DM phrase; cancellation releases lock and discards secrets", async (t) => {
  const phrase = "bind 111111111111111111111111";
  const { api } = await fixture(t, {
    qq: async () => ({ appId: "qq-test", secret: "private-token" }),
    qqOwner: async (a, s, { signal, print }) => {
      print("Never echo this provider detail. " + phrase);
      return pending(signal);
    },
  });
  await api.pair({ channel: "qq" });
  const result = await by(api, (x) => x.pairing?.prompt === "phrase");
  assert.equal(result.pairing.phrase, phrase);
  assert.doesNotMatch(JSON.stringify(result), /echo this|private-token/);
  await assert.rejects(api.answer({ value: phrase }), { statusCode: 409 });
  await api.cancel();
  assert.equal((await api.snapshot()).pairing, null);
  await absent(file("qq.auth.json"));
  await absent(file("qq.lock"));
});

test("WeChat QR/PIN stays ephemeral, single channel pairing coexists with another listener lock", async (t) => {
  let finish, supplied;
  const gate = new Promise((r) => (finish = r));
  const { api } = await fixture(t, {
    weixin: async ({ qrDisplay, readPin, signal }) => {
      qrDisplay("https://liteapp.weixin.qq.com/q/test-only");
      supplied = await readPin(signal);
      await gate;
      return {
        owner: "wx-testowner",
        token: "test-private-token",
        base: "https://ilinkai.weixin.qq.com",
        bot: "bot",
      };
    },
  });
  const unlock = await acquire("qq");
  try {
    await api.pair({ channel: "weixin" });
    await by(api, (x) => x.pairing?.prompt === "pin");
    await assert.rejects(api.answer({ value: "letters" }), { statusCode: 400 });
    await api.answer({ value: "12345" });
    assert.equal(supplied, "12345");
    assert.doesNotMatch(JSON.stringify(await api.snapshot()), /12345/);
    finish();
    await by(api, (x) => x.pairing?.status === "done");
    await api.cancel();
  } finally {
    await unlock();
  }
  assert.equal((await credential("weixin")).token, "test-private-token");
  assert.doesNotMatch(
    JSON.stringify(await api.snapshot()),
    /test-private-token|wx-testowner/,
  );
});

test("failed unbind restores both untouched private blobs without reading/decrypting them", async (t) => {
  const { api } = await fixture(t, {
    persist: async () => {
      throw Error("simulated disk failure");
    },
  });
  await writeFile(file("qq.auth.json"), "old credential blob");
  await writeFile(file("qq.state.json"), "old state blob");
  await assert.rejects(api.unbind({ channel: "qq" }));
  assert.equal(
    await readFile(file("qq.auth.json"), "utf8"),
    "old credential blob",
  );
  assert.equal(await readFile(file("qq.state.json"), "utf8"), "old state blob");
});

test("existing QQ AppID/secret uses verified private DM binding without QR or secret echo", async (t) => {
  let complete;
  const proof = new Promise((r) => (complete = r)),
    phrase = "bind 222222222222222222222222";
  const manual = { appId: "123456789", secret: "manual-only-fixture" };
  const { api } = await fixture(t, {
    qq: () => assert.fail("manual pairing cannot request a QR"),
    qqOwner: async (app, secret, { print }) => {
      assert.equal(app, manual.appId);
      assert.equal(secret, manual.secret);
      print("Send: " + phrase);
      return proof;
    },
  });
  await assert.rejects(api.pair({ channel: "weixin", manual }), {
    statusCode: 400,
  });
  await assert.rejects(
    api.pair({ channel: "qq", manual: { ...manual, secret: "bad value" } }),
    { statusCode: 400 },
  );
  await api.pair({ channel: "qq", manual });
  const s = await by(api, (x) => x.pairing?.prompt === "phrase");
  assert.equal(s.pairing.phrase, phrase);
  assert.doesNotMatch(JSON.stringify(s), /123456789|manual-only-fixture/);
  await absent(file("qq.auth.json"));
  complete("owner-fixture");
  await by(api, (x) => x.pairing?.status === "done" && x.bound.qq);
  await api.cancel();
  assert.equal((await credential("qq")).secret, manual.secret);
});

test("provider failure and expired QR do not expose upstream errors, credentials or stale QR", async (t) => {
  const { api } = await fixture(t, {
    weixin: async ({ qrDisplay }) => {
      qrDisplay("https://liteapp.weixin.qq.com/one");
      throw Error("https://provider/?token=SECRET");
    },
  });
  await api.pair({ channel: "weixin" });
  const failed = await by(api, (x) => x.pairing?.status === "failed");
  assert.doesNotMatch(JSON.stringify(failed), /data:image|token=SECRET/);
  await api.cancel();
  await absent(file("weixin.auth.json"));
  assert.throws(() => qrImage("javascript:bad", "weixin"));
  assert.throws(() => qrImage("https://other.example/x", "qq"));
});
test("local model is passed as data to Codex turn/start; defaults and privileges unchanged", async (t) => {
  const rpc = new EventEmitter(),
    reqs = [];
  rpc.init = async () => {};
  rpc.close = () => {};
  const id = "11111111-1111-1111-1111-111111111111";
  rpc.request = async (method, p) => {
    if (method === "thread/start") return { thread: { id } };
    if (method === "turn/start") {
      reqs.push(p);
      queueMicrotask(() =>
        rpc.emit("event", {
          method: "turn/completed",
          params: {
            threadId: id,
            turn: { id: "test", status: "completed", items: [] },
          },
        }),
      );
      return { turn: { id: "test" } };
    }
    assert.fail("unexpected RPC");
  };
  for (const model of ["gpt-test.2", ""]) {
    const c = new Codex(
      { workspace: process.cwd(), model },
      { factory: () => rpc },
    );
    await c.run("", "local test", async () => {});
    c.close();
  }
  assert.equal(reqs[0].model, "gpt-test.2");
  assert.equal(reqs[1].model, undefined);
  assert.equal(reqs[0].sandboxPolicy.type, "readOnly");
  assert.equal(reqs[0].approvalPolicy, "on-request");
  assert.throws(() => modelName("--flag"));
  assert.equal(modelName("proxy/model@v2+fast"), "proxy/model@v2+fast");
  assert.throws(() => modelName("test\nno"));
});

test("changing an existing GUI workspace releases incompatible thread pins atomically, retaining both accounts and receipt cursors", async (t) => {
  const { api, dir, root } = await fixture(t),
    other = path.join(root, "another-project");
  await mkdir(other);
  const previous = await config();
  previous.workspace = dir;
  for (const n of ["weixin", "qq"]) {
    previous[n].threadId = "11111111-1111-1111-1111-111111111111";
    await save(n + ".state.json", {
      identity: n + ":old-owner",
      cursor: "unchanged",
      reply: "unchanged",
      seen: ["already handled"],
      thread: "11111111-1111-1111-1111-111111111111",
    });
  }
  previous.qq.owner = "owner";
  await save("config.json", previous);
  const before = await api.snapshot();
  await api.configure({
    revision: before.revision,
    config: { ...before.config, workspace: other },
  });
  const next = await config();
  assert.equal(next.qq.owner, "owner");
  for (const n of ["weixin", "qq"]) {
    assert.equal(next[n].threadId, "");
    assert.ok(next[n].conversationEpoch);
    const state = await makeStore(
      n,
      n + ":old-owner",
      next[n].conversationEpoch,
    );
    assert.equal(state.data.thread, null);
    assert.equal(state.data.cursor, "unchanged");
    assert.equal(state.data.reply, "unchanged");
    assert.deepEqual(state.data.seen, ["already handled"]);
    await state.update({ thread: "new-native-thread" });
    assert.equal(
      (await makeStore(n, n + ":old-owner", next[n].conversationEpoch)).data
        .thread,
      "new-native-thread",
    );
  }
});
test("a confirmed dead, marked desktop QR/config lock can be recovered; ordinary legacy locks are never removed", async (t) => {
  const { api } = await fixture(t);
  const dead = spawnSync(process.execPath, ["--version"], {
    windowsHide: true,
  });
  assert.equal(dead.status, 0);
  await writeFile(
    file("weixin.lock"),
    "codex-im-desktop/1 " + dead.pid + " " + randomUUID(),
  );
  await api.unbind({ channel: "weixin" });
  await absent(file("weixin.lock"));
  await writeFile(file("weixin.lock"), String(dead.pid));
  await assert.rejects(api.unbind({ channel: "weixin" }), { statusCode: 409 });
  assert.equal(await readFile(file("weixin.lock"), "utf8"), String(dead.pid));
});
