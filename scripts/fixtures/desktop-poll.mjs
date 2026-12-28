// Maintainer smoke preloader, never shipped with the GUI. Even on unexpected
// input there is no fallback to the network. Only a fixture /status message is eligible.
import path from "node:path";
import os from "node:os";
import { access, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
const d = process.env.TERNPOST_HOME || "",
  root = path.dirname(d);
if (
  path.basename(d) !== "data" ||
  !path.basename(root).startsWith("ternpost-gui-e2e-") ||
  path.dirname(root) !== os.tmpdir()
)
  throw Error("Only an isolated Ternpost smoke fixture is allowed here.");
let delivered = false;
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  if (u.origin !== "https://ilinkai.weixin.qq.com")
    throw Error("Offline test only.");
  opts.signal?.throwIfAborted();
  if (u.pathname === "/ilink/bot/getupdates") {
    await delay(50, undefined, { signal: opts.signal });
    const ready = await access(path.join(d, "inject-fixture")).then(
      () => true,
      () => false,
    );
    if (!delivered && ready) {
      delivered = true;
      return Response.json({
        ret: 0,
        msgs: [
          {
            message_type: 1,
            from_user_id: "fixture-owner",
            message_id: "fixture-1",
            create_time_ms: Date.now(),
            context_token: "fixture-conversation",
            item_list: [{ type: 1, text_item: { text: "/status" } }],
          },
        ],
        get_updates_buf: "1",
      });
    }
    return Response.json({ ret: 0, msgs: [] });
  }
  if (u.pathname === "/ilink/bot/sendmessage") {
    const m = JSON.parse(opts.body).msg;
    if (
      !delivered ||
      m.to_user_id !== "fixture-owner" ||
      m.context_token !== "fixture-conversation" ||
      !/^Ternpost: /.test(m.item_list?.[0]?.text_item?.text || "")
    )
      throw Error("Unexpected offline response.");
    await writeFile(
      path.join(d, "fixture-response-observed"),
      "read-only status reply matched\n",
    );
    return Response.json({ ret: 0 });
  }
  throw Error("No other test route is supported.");
};
