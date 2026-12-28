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
export async function channel(name, cfg) {
  channelName(name);
  return name === "qq"
    ? qqChannel(cfg.qq || {}, {
        secret:
          process.env.TERNPOST_QQ_SECRET || (await credential("qq")).secret,
      })
    : weixinChannel(await weixinAuth());
}
export async function notify(name, text) {
  const cfg = await config();
  const s = await channel(name, cfg);
  const state = await readState(name, s.identity);
  await s.send(text, name === "weixin" ? state.reply : undefined);
  return "Accepted by the service; delivery to the phone is not independently confirmed.";
}
export async function status() {
  const c = await config();
  return {
    workspaceConfigured: !!c.workspace,
    qqConfigured:
      validId(c.qq?.appId) &&
      validId(c.qq?.owner) &&
      (!!process.env.TERNPOST_QQ_SECRET ||
        (await access(file("qq.auth.json")).then(
          () => true,
          () => false,
        ))),
    weixinPaired: await access(file("weixin.auth.json")).then(
      () => true,
      () => false,
    ),
    note: "Configuration only. This check makes no network requests.",
  };
}
