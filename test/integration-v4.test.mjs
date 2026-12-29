import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  realpath,
  rm,
  symlink,
  writeFile,
  access,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  config,
  save,
  ensureWorkspace,
  defaultWorkspace,
} from "../plugins/codex-im/src/config.mjs";
import { readExport } from "../plugins/codex-im/src/files.mjs";
import { handle } from "../plugins/codex-im/src/mcp.mjs";
import {
  notify,
  notifyFile,
  status,
} from "../plugins/codex-im/src/services.mjs";
import { weixinChannel } from "../plugins/codex-im/src/weixin.mjs";
import { ApiError } from "../plugins/codex-im/src/net.mjs";

async function local(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "codex-im-v4-"));
  const old = {
    CODEX_HOME: process.env.CODEX_HOME,
    CODEX_IM_HOME: process.env.CODEX_IM_HOME,
  };
  process.env.CODEX_HOME = path.join(dir, ".codex");
  process.env.CODEX_IM_HOME = path.join(dir, "private");
  t.after(async () => {
    for (const [name, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}
test("default workspace follows CODEX_HOME without probing the project or changing explicit settings", async (t) => {
  const dir = await local(t);
  const c = await config();
  assert.equal(c.workspace, path.join(dir, ".codex", "im"));
  assert.equal((await status()).fileLimitMiB.qq, 200);
  await assert.rejects(access(c.workspace), { code: "ENOENT" });
  await ensureWorkspace(c.workspace);
  await access(c.workspace);
  for (const workspace of ["", path.join(dir, "existing")]) {
    await save("config.json", { workspace });
    assert.equal((await config()).workspace, workspace);
    await assert.rejects(access(path.join(dir, "existing")), {
      code: "ENOENT",
    });
  }
});
test("owner DMs can send IM artifacts but cannot reach CODEX_HOME credentials, nested secrets or aliases", async (t) => {
  const dir = await local(t);
  const workspace = await ensureWorkspace(defaultWorkspace());
  const cfg = { workspace };
  await writeFile(path.join(workspace, "note.txt"), "ok");
  const auth = path.join(dir, ".codex", "auth.json");
  await writeFile(auth, "fixture");
  await mkdir(path.join(workspace, ".codex"));
  await writeFile(path.join(workspace, ".codex", "notice.txt"), "denied");
  assert.equal(
    (await readExport(cfg, "weixin", "note.txt")).bytes.toString(),
    "ok",
  );
  assert.equal(
    (
      await readExport(
        { ...cfg, workspace: await realpath(workspace) },
        "qq",
        "note.txt",
      )
    ).bytes.toString(),
    "ok",
  );
  for (const f of [auth, "../auth.json", ".codex/notice.txt"])
    await assert.rejects(readExport(cfg, "qq", f));
  const alias = path.join(workspace, "other");
  await symlink(
    path.dirname(workspace),
    alias,
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(readExport(cfg, "qq", path.join(alias, "auth.json")));
  assert.equal(await realpath(path.dirname(workspace)), await realpath(alias));
});
test("a canonical workspace works when CODEX_HOME uses a different profile path", async (t) => {
  const dir = await local(t);
  const profile = path.join(dir, "profile");
  const alias = path.join(dir, "alias");
  await mkdir(profile);
  await symlink(
    profile,
    alias,
    process.platform === "win32" ? "junction" : "dir",
  );
  process.env.CODEX_HOME = path.join(alias, ".codex");
  const workspace = await realpath(await ensureWorkspace(defaultWorkspace()));
  await writeFile(path.join(workspace, "report.txt"), "ok");
  await writeFile(path.join(workspace, "..", "private.txt"), "private");
  const file = await readExport({ workspace }, "qq", "report.txt");
  assert.equal(file.bytes.toString(), "ok");
  await assert.rejects(
    readExport({ workspace }, "qq", "../private.txt"),
    /credential/,
  );
});

test("a junction cannot become the implicit workspace", async (t) => {
  const dir = await local(t);
  await mkdir(path.join(dir, ".codex"));
  await symlink(
    dir,
    defaultWorkspace(),
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(ensureWorkspace(defaultWorkspace()));
});
test("WeChat sends only the latest matching context when available and may omit it on the wire", async (t) => {
  await local(t);
  const cfg = await config();
  await ensureWorkspace(cfg.workspace);
  await writeFile(path.join(cfg.workspace, "check.txt"), "test");
  const sent = [];
  const service = weixinChannel(
    { owner: "owner", bot: "bot", token: "fixture" },
    {
      fetcher: async (url, init) => {
        if (url.endsWith("/getuploadurl"))
          return Response.json({ upload_param: "local-fixture" });
        if (url.endsWith("/sendmessage")) {
          sent.push(JSON.parse(init.body).msg);
          return Response.json({ ret: 0 });
        }
        return new Response(null, {
          headers: { "x-encrypted-param": "receipt" },
        });
      },
    },
  );
  const options = { cfg, serviceFactory: async () => service };
  await notify("weixin", "done", options);
  await notifyFile("weixin", "check.txt", options);
  await save("weixin.state.json", { identity: "other", reply: "foreign" });
  await notify("weixin", "again", options);
  await save("weixin.state.json", {
    identity: service.identity,
    reply: "latest",
  });
  await notify("weixin", "result", options);
  await save("weixin.state.json", {
    identity: service.identity,
    reply: "latest",
    lastInboundAt: Date.now() - 25 * 3600000,
  });
  assert.match(
    await notify("weixin", "requested", options),
    /estimated WeChat 24-hour/,
  );
  assert.deepEqual(
    sent.map((m) => m.context_token),
    [undefined, undefined, undefined, "latest", "latest"],
  );
  assert.deepEqual(
    sent.map((m) => m.item_list[0].type),
    [1, 4, 1, 1, 1],
  );
  assert.ok(sent.every((m) => m.to_user_id === "owner"));
});
test("binding changes during file snapshot cancel delivery before upload", async (t) => {
  await local(t);
  const cfg = {
    workspace: await ensureWorkspace(defaultWorkspace()),
  };
  await writeFile(path.join(cfg.workspace, "done.txt"), "test");
  let uploads = 0;
  await assert.rejects(
    notifyFile("weixin", "done.txt", {
      cfg,
      serviceFactory: async () => {
        await save("weixin.auth.json", { data: "rotated" });
        return { identity: "replacement", sendFile: async () => uploads++ };
      },
    }),
    /changed/,
  );
  assert.equal(uploads, 0);
});
test("MCP opens settings only on explicit invocation, validates group arguments and redacts private errors", async () => {
  const call = (name, args, api) =>
    handle(
      { id: 12, method: "tools/call", params: { name, arguments: args } },
      api,
    );
  let count = 0;
  const api = {
    openSettings: async () => {
      count++;
      return "ok";
    },
  };
  assert.ok(
    (await call("open_settings", { url: "https://example.invalid" }, api))
      .error,
  );
  assert.equal(count, 0);
  assert.equal(
    (await call("open_settings", {}, api)).result.content[0].text,
    "ok",
  );
  assert.equal(count, 1);
  const bad = await call(
    "open_settings",
    {},
    {
      openSettings: async () => {
        throw Error("private-ticket");
      },
    },
  );
  assert.ok(bad.result.isError);
  assert.doesNotMatch(JSON.stringify(bad), /private-ticket/);
  const args = { alias: "team", text: "ok" };
  assert.ok((await call("notify_group", { ...args, member: null }, {})).error);
  for (const [code, hint] of [
    [40034101, /不在目标群/],
    [40054003, /不在目标群/],
    [40054002, /禁言/],
    [40034105, /群主/],
    [40034100, /上限/],
  ]) {
    const blocked = await call("notify_group", args, {
      notifyGroup: async () => {
        throw new ApiError("QQ", 400, code);
      },
    });
    assert.match(blocked.result.content[0].text, hint);
  }
});
test("MCP distinguishes QQ send restrictions and the WeChat reply window without redirecting or retrying", async () => {
  for (const [channel, code, hint] of [
    ["qq", 40034035, /允许主动发消息/],
    ["qq", 40034111, /时段/],
    ["qq", 40034145, /每日/],
    ["weixin", -14, /重新绑定/],
    ["weixin", -1, /24 小时.*\/status/],
  ]) {
    const targets = [];
    const response = await handle(
      {
        id: 1,
        method: "tools/call",
        params: { name: "notify", arguments: { channel, text: "done" } },
      },
      {
        async notify(target) {
          targets.push(target);
          throw new ApiError(target === "qq" ? "QQ" : "iLink", 400, code);
        },
      },
    );
    assert.deepEqual(targets, [channel]);
    assert.ok(response.result.isError);
    assert.match(response.result.content[0].text, hint);
  }
});
