import { access, stat } from "node:fs/promises";
import {
  channelName,
  config,
  validId,
  credential,
  weixinAuth,
  readJSON,
  readState,
  file,
} from "./config.mjs";
import { qqChannel } from "./qq.mjs";
import { groupList } from "./qq-groups.mjs";
import { weixinChannel, weixinWindow } from "./weixin.mjs";
import { readExport, fileLimitMiB } from "./files.mjs";

export async function channel(name, cfg) {
  channelName(name);
  return name === "qq"
    ? qqChannel(cfg.qq || {}, {
        secret:
          process.env.CODEX_IM_QQ_SECRET || (await credential("qq")).secret,
      })
    : weixinChannel(await weixinAuth());
}
// A file snapshot can take long enough for the binding or export permission to
// change. Pin both atomic files around selection and credential lookup.
async function revision(name) {
  const identity = async (key) => {
    try {
      const s = await stat(file(key), { bigint: true });
      return [s.dev, s.ino, s.size, s.ctimeNs].join(":");
    } catch (e) {
      if (e.code === "ENOENT") return "";
      throw e;
    }
  };
  const [binding, settings, busy] = await Promise.all([
    identity(name + ".auth.json"),
    identity("config.json"),
    identity("setup-commit.lock"),
  ]);
  if (busy) throw Error("A settings change is in progress.");
  return binding + "/" + settings;
}
async function destination(
  name,
  { cfg, serviceFactory = channel, image, video, signal },
  request,
) {
  channelName(name);
  const expected = await revision(name);
  cfg ??= await config();
  signal?.throwIfAborted();
  const attachment =
    request === undefined
      ? undefined
      : await readExport(cfg, name, request, { image, video });
  signal?.throwIfAborted();
  const service = await serviceFactory(name, cfg);
  const state =
    name === "weixin" ? await readState(name, service.identity) : {};
  if (expected !== (await revision(name)))
    throw Error("Binding or settings changed. Delivery cancelled.");
  signal?.throwIfAborted();
  const expired = weixinWindow(state.lastInboundAt)?.expired;
  return { service, context: state.reply, attachment, expired };
}
const accepted = (expired) =>
  "Accepted by the service. Receipt on the device is unconfirmed." +
  (expired
    ? " The estimated WeChat 24-hour window has elapsed. DM /status to refresh it."
    : "");
export async function notify(name, text, options = {}) {
  const { service, context, expired } = await destination(name, options);
  await service.send(text, context, options.signal, { proactive: true });
  return accepted(expired);
}
export async function notifyGroup(target, text, member, options = {}) {
  const { service } = await destination("qq", options);
  await service.sendGroup(target, text, member, options.signal);
  return accepted();
}
export async function notifyFile(name, request, options = {}) {
  if (typeof request !== "string") throw Error("Specify one file.");
  const { service, context, attachment, expired } = await destination(
    name,
    options,
    request,
  );
  await service.sendFile(attachment, context, options.signal, {
    proactive: true,
    ...(options.image && { image: true }),
    ...(options.video && { video: true }),
  });
  return (
    (options.image
      ? "Image preview "
      : options.video
        ? "Video preview "
        : "Native file ") +
    attachment.name +
    " (" +
    attachment.bytes.length +
    " bytes): " +
    accepted(expired)
  );
}
export async function status() {
  const c = await config();
  const exists = async (n) =>
    access(file(n)).then(
      () => true,
      () => false,
    );
  const dotConfigured = Boolean(
    c.dot?.tunnelId && (await exists("dot.auth.json")),
  );
  let dot = { channels: [], notificationChannels: [], defaultChannel: "off" };
  if (dotConfigured) {
    const { dotAccess } = await import("./dot.mjs");
    dot = await dotAccess(c);
  }
  const weixinPaired = await exists("weixin.auth.json");
  const lastInboundAt = weixinPaired
    ? (await readJSON("weixin.state.json", {}).catch(() => ({})))?.lastInboundAt
    : undefined;
  return {
    workspaceConfigured: !!c.workspace,
    qqConfigured:
      validId(c.qq?.appId) &&
      validId(c.qq?.owner) &&
      (!!process.env.CODEX_IM_QQ_SECRET || (await exists("qq.auth.json"))),
    weixinPaired,
    weixinReplyWindow: weixinWindow(lastInboundAt),
    dotConfigured,
    dotAuthorizedChannels: dot.channels,
    dotNotificationChannel: dot.defaultChannel,
    dotNotificationChannels: dot.notificationChannels,
    defaultEngines: { qq: c.qq.engine, weixin: c.weixin.engine },
    qqGroupReplies: c.qq.groupReplies,
    qqGroupPermission: c.qq.groupPermission,
    qqNotificationGroups: groupList(c.qq.groups)
      .map((g) => g.alias)
      .filter(Boolean),
    permissions: { qq: c.qq?.permission, weixin: c.weixin?.permission },
    allowApprovals: { qq: c.qq.allowApprovals, weixin: c.weixin.allowApprovals },
    turnTimeoutMinutes: c.turnTimeoutMinutes,
    identityPromptConfigured: {
      qq: Boolean(c.qq?.prompt),
      weixin: Boolean(c.weixin?.prompt),
    },
    groupIdentityPromptConfigured: {
      qq: Boolean(c.qq?.groupPrompt),
      weixin: Boolean(c.weixin?.groupPrompt),
    },
    nativeFilesEnabled:
      c.filesEnabled === true && !!(c.fileRoot || c.workspace),
    fileLimitMiB:
      c.filesEnabled === true
        ? { qq: fileLimitMiB(c, "qq"), weixin: fileLimitMiB(c, "weixin") }
        : null,
    listenerLocks: {
      qq: await exists("qq.lock"),
      weixin: await exists("weixin.lock"),
    },
    note: "Local settings only. Listener locks do not verify connectivity, Dot subscription or delivery.",
  };
}
