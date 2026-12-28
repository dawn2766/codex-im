import { access } from "node:fs/promises";
import {
  channelName,
  config,
  validId,
  credential,
  weixinAuth,
  readState,
  file,
} from "./config.mjs";
import { qqChannel } from "./qq.mjs";
import { weixinChannel } from "./weixin.mjs";
import { readExport, fileLimitMiB } from "./files.mjs";

export async function channel(name, cfg) {
  channelName(name);
  return name === "qq"
    ? qqChannel(cfg.qq || {}, {
        secret:
          process.env.TERNPOST_QQ_SECRET || (await credential("qq")).secret,
      })
    : weixinChannel(await weixinAuth());
}
async function destination(name, cfg, serviceFactory = channel) {
  const service = await serviceFactory(channelName(name), cfg);
  const state = await readState(name, service.identity);
  return { service, context: name === "weixin" ? state.reply : undefined };
}
const accepted =
  "Accepted by the service; delivery to the phone is not independently confirmed.";
export async function notify(name, text) {
  const { service, context } = await destination(name, await config());
  await service.send(text, context);
  return accepted;
}
export async function notifyFile(
  name,
  request,
  { cfg, serviceFactory = channel } = {},
) {
  channelName(name);
  cfg ??= await config();
  const attachment = await readExport(cfg, name, request);
  const { service, context } = await destination(name, cfg, serviceFactory);
  await service.sendFile(attachment, context);
  return (
    "Native file " +
    attachment.name +
    " (" +
    attachment.bytes.length +
    " bytes): " +
    accepted
  );
}
export async function status() {
  const c = await config();
  const exists = async (n) =>
    access(file(n)).then(
      () => true,
      () => false,
    );
  return {
    workspaceConfigured: !!c.workspace,
    qqConfigured:
      validId(c.qq?.appId) &&
      validId(c.qq?.owner) &&
      (!!process.env.TERNPOST_QQ_SECRET || (await exists("qq.auth.json"))),
    weixinPaired: await exists("weixin.auth.json"),
    permissions: { qq: c.qq?.permission, weixin: c.weixin?.permission },
    turnTimeoutMinutes: c.turnTimeoutMinutes,
    initialPresets: { qq: c.qq?.preset, weixin: c.weixin?.preset },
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
    note: "Local configuration only; a lock is not proof of a live listener. No network requests.",
  };
}
