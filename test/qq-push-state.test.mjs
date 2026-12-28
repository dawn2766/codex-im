import test from "node:test";
import assert from "node:assert/strict";
import { qqChannel } from "../plugins/codex-im/src/qq.mjs";
import { ApiError, deliveryHint } from "../plugins/codex-im/src/net.mjs";

function fixture(...responses) {
  const paths = [];
  const qq = qqChannel(
    { appId: "app", owner: "owner" },
    {
      secret: "mock",
      async fetcher(url, options) {
        if (url.endsWith("/getAppAccessToken"))
          return Response.json({ access_token: "mock", expires_in: 7200 });
        paths.push([options.method, new URL(url).pathname]);
        const [data, status = 200] = responses.shift();
        return Response.json(data, { status });
      },
    },
  );
  return { qq, paths };
}

test("QQ /status reads the live group push switch independently of DM, admin and inbound settings", async () => {
  const { qq, paths } = fixture(
    [{ allow_proactive_msg: true }],
    [
      {
        allow_proactive_msg: false,
        recv_msg_setting: "all",
        member_role: "admin",
        member_openid: "hidden",
        admin_permissions: [
          { permission: "at_all_members", group_authorized: true },
        ],
      },
    ],
    [{ allow_proactive_msg: true, recv_msg_setting: "only_mention" }],
  );
  assert.match(await qq.pushStatus(), /私聊主动通知已开启/);
  const status = await qq.pushStatus("team");
  assert.match(status, /本群主动通知已关闭.*1–3 次.*55 分钟.*回复原消息/);
  assert.match(
    status,
    /接收机器人推送.*群主.*机器人主动在群聊内发言.*\/status/,
  );
  assert.doesNotMatch(status, /hidden|admin|all|owner|team/);
  assert.match(await qq.pushStatus("team"), /本群主动通知已开启.*频率/);
  assert.deepEqual(paths, [
    ["GET", "/v2/users/owner/info"],
    ["GET", "/v2/groups/team/bot_state"],
    ["GET", "/v2/groups/team/bot_state"],
  ]);
});

test("only explicit QQ denials for the requested destination mean push is disabled", async () => {
  const { qq, paths } = fixture(
    [{ code: 40034105, message: "private" }, 403],
    [{ err_code: 40034035 }],
    [{ code: 40034105 }, 400],
    [{ code: 40034035 }, 400],
    [{ allow_proactive_msg: "false" }],
    [{ code: 40073004 }, 403],
    [{ code: 40034100, message: "private" }, 429],
  );
  assert.equal(await qq.allowsPush("team"), false);
  assert.equal(await qq.allowsPush(), false);
  assert.equal(await qq.allowsPush(), undefined);
  assert.equal(await qq.allowsPush("team"), undefined);
  assert.equal(await qq.allowsPush("team"), undefined);
  assert.equal(await qq.allowsPush("team"), undefined);
  const unknown = await qq.pushStatus("team");
  assert.match(unknown, /暂时无法查询/);
  assert.doesNotMatch(unknown, /已关闭|已开启|private/);
  assert.equal(paths.length, 7);
});

test("QQ distinguishes push authorization, rate and quota errors without replaying group posts", async () => {
  const { qq, paths } = fixture([{ code: 40034105, message: "private" }, 400]);
  await assert.rejects(
    qq.sendGroup({ groupOpenid: "team" }, "test"),
    (error) => {
      const hint = deliveryHint(error);
      assert.match(hint, /QQ 拒绝.*群主.*机器人主动在群聊内发言.*\/status/);
      assert.doesNotMatch(hint, /private|40034105/);
      return true;
    },
  );
  assert.deepEqual(paths, [["POST", "/v2/groups/team/messages"]]);
  const hint = (code) => deliveryHint(new ApiError("QQ", 400, code));
  assert.match(hint(40073001), /频率上限/);
  assert.match(hint(40034146), /每日上限/);
  assert.match(hint(40073004), /没有发送权限/);
  assert.doesNotMatch(hint(40073004), /群主|开关/);
});
