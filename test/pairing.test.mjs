import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { QQBot } from "@tencent-connect/qqbot-nodejs";
import { login } from "../plugins/codex-im/src/weixin.mjs";
import { pairQQ } from "../plugins/codex-im/src/qq.mjs";
import {
  saveCredential,
  credential,
  file,
} from "../plugins/codex-im/src/config.mjs";
test("installed official QQ SDK exposes supported local methods without network", () => {
  const bot = new QQBot({
    appId: "fixture",
    appSecret: "not-a-real-secret",
    accountId: "fixture",
  });
  assert.equal(typeof bot.on, "function");
  assert.equal(typeof bot.start, "function");
  assert.equal(typeof bot.stop, "function");
  bot.stop();
});
test("QR tolerates a transient poll failure and submits only user-entered PIN to confirmed origin", async () => {
  let i = 0,
    asked = 0;
  const r = await login({
    qrDisplay() {},
    wait: async () => {},
    readPin: async () => {
      asked++;
      return "3819";
    },
    fetcher: async (url) => {
      i++;
      if (i === 1)
        return Response.json({
          qrcode: "q",
          qrcode_img_content: "local-fixture",
        });
      if (i === 2) return Response.json({}, 503);
      if (i === 3) return Response.json({ status: "need_verifycode" });
      assert.equal(new URL(url).searchParams.get("verify_code"), "3819");
      assert.equal(new URL(url).hostname, "ilinkai.weixin.qq.com");
      return Response.json({
        status: "confirmed",
        bot_token: "fake",
        ilink_user_id: "self",
      });
    },
  });
  assert.equal(asked, 1);
  assert.equal(r.owner, "self");
});
test("QQ pairing honors external cancellation during a wait", async () => {
  const a = new AbortController();
  await assert.rejects(
    pairQQ("app", "test", {
      signal: a.signal,
      print() {},
      gatewayFn: async (_a, _s, _cb, signal) => {
        a.abort();
        assert.ok(signal.aborted);
      },
    }),
    { name: "AbortError" },
  );
});
test("credentials use local protected storage and correctly roundtrip (fixture data only)", async (t) => {
  const prev = process.env.CODEX_IM_HOME;
  process.env.CODEX_IM_HOME = await mkdtemp(
    path.join(os.tmpdir(), "codex-im-cred-test-"),
  );
  const tmp = process.env.CODEX_IM_HOME;
  t.after(() => rm(tmp, { recursive: true, force: true }));
  t.after(() => {
    if (prev == null) delete process.env.CODEX_IM_HOME;
    else process.env.CODEX_IM_HOME = prev;
  });
  const fixture = { secret: "synthetic-test-only" };
  await saveCredential("qq", fixture);
  assert.deepEqual(await credential("qq"), fixture);
  if (process.platform === "win32")
    assert.ok(
      !(await readFile(file("qq.auth.json"), "utf8")).includes(fixture.secret),
    );
  else assert.equal((await stat(file("qq.auth.json"))).mode & 0o777, 0o600);
});
