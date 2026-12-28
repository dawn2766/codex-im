import { createHash, randomUUID } from "node:crypto";
import {
  officialUrl,
  signingKey,
  verifyCallback,
  postEvent,
  resolveCallback,
} from "./dot-callback.mjs";
import {
  channelOK,
  EVENT,
  exact,
  idOK,
  mcpTransport,
  RpcError,
  routeOK,
  textOK,
} from "./dot-mcp.mjs";

const DAY = 86400000,
  MAX_QUEUE = 64,
  HISTORY = 128,
  ATTEMPTS = 5,
  NOTICE_TTL = 60000;
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const digest = (d) => hash([d.message_id, d.channel, d.text]);
const validData = (d, stored = false) =>
  (exact(d, ["channel", "message_id", "text"]) ||
    (stored &&
      exact(d, ["channel", "message_id", "text", "delivery_route"]) &&
      routeOK(d.delivery_route))) &&
  channelOK(d.channel) &&
  idOK(d.message_id) &&
  textOK(d.text);
const contextOK = (s) =>
  typeof s === "string" &&
  s.length <= 4096 &&
  Buffer.byteLength(s) <= 4096 &&
  s.isWellFormed() &&
  !/[\x00-\x1f\x7f]/.test(s);
const writeOK = (s) => s === "reserved" || s === "sent";
const eventId = () => "evt_" + randomUUID();
const fail = (code) => {
  throw Error("DOT_" + code);
};
const subId = (owner, url, channel) =>
  "sub_" + hash([owner, url, EVENT, channel]).slice(0, 32);
const blank = (owner) => ({
  version: 1,
  owner,
  sub: null,
  queue: [],
  history: [],
  notices: [],
});

// Reject corrupt or cross-owner storage before issuing any request. load/save
// must be owner-scoped, atomic and confidential; queue entries contain IM text.
function restore(owner, stored) {
  if (stored == null) return blank(owner);
  const s = structuredClone(stored);
  try {
    if (
      s.owner !== owner ||
      s.version !== 1 ||
      !Array.isArray(s.history) ||
      s.history.length > HISTORY ||
      !Array.isArray(s.queue) ||
      s.queue.length > MAX_QUEUE ||
      !Array.isArray(s.notices) ||
      s.notices.length > HISTORY
    )
      fail("STATE");
    if (!s.sub && (s.queue.length || s.history.length)) fail("STATE");
    if (s.sub) {
      const {
        id,
        url,
        channel,
        until,
        verified,
        secret,
        previous,
        rotateUntil,
      } = s.sub;
      if (
        officialUrl(url).href !== url ||
        subId(owner, url, channel) !== id ||
        (channel !== null && !channelOK(channel)) ||
        !Number.isSafeInteger(until) ||
        !Number.isSafeInteger(verified) ||
        until > Date.now() + DAY
      )
        fail("STATE");
      signingKey(secret);
      if (previous) {
        signingKey(previous);
        if (!Number.isSafeInteger(rotateUntil)) fail("STATE");
      }
    }
    for (const h of s.history)
      if (
        !idOK(h.id) ||
        !channelOK(h.channel) ||
        typeof h.hash !== "string" ||
        !Number.isSafeInteger(h.time) ||
        !contextOK(h.context) ||
        (h.write != null && !writeOK(h.write))
      )
        fail("STATE");
    for (const n of s.notices)
      if (
        typeof n.key !== "string" ||
        !Number.isSafeInteger(n.time) ||
        !writeOK(n.write)
      )
        fail("STATE");
    for (const { event, attempts, due, context, write } of s.queue) {
      if (
        !exact(event, ["eventId", "timestamp", "name", "data", "cursor"]) ||
        event.name !== EVENT ||
        !idOK(event.eventId) ||
        !Number.isFinite(Date.parse(event.timestamp)) ||
        event.cursor !== null ||
        !validData(event.data, true) ||
        (s.sub.channel && event.data.channel !== s.sub.channel) ||
        !Number.isSafeInteger(due) ||
        !Number.isInteger(attempts) ||
        attempts < 0 ||
        attempts > ATTEMPTS ||
        !contextOK(context) ||
        (write != null && !writeOK(write))
      )
        fail("STATE");
    }
  } catch {
    fail("STATE");
  }
  return s;
}

// One instance per authenticated configuration. A second parameter is reserved
// for offline tests; never pass configuration data as a transport function.
export async function createDotEvents(
  {
    owner,
    load,
    save,
    authorize,
    execute,
    log,
    deliveryRoutes,
    allowCloudflareDns = false,
  },
  transport,
) {
  if (
    typeof owner !== "string" ||
    !owner.trim() ||
    [load, save, authorize, execute].some((fn) => typeof fn !== "function") ||
    (deliveryRoutes !== undefined &&
      (typeof deliveryRoutes?.issue !== "function" ||
        typeof deliveryRoutes?.resolve !== "function")) ||
    (transport !== undefined && typeof transport !== "function")
  )
    fail("CONFIG");
  const config = { allowCloudflareDns, transport };
  const audit = (name, fields = {}) => {
    try {
      Promise.resolve(log?.(name, fields)).catch(() => {});
    } catch {}
  };
  let state;
  try {
    state = restore(owner, await load());
  } catch {
    fail("STATE");
  }
  let timer,
    immediate,
    running = false,
    closed = false,
    blocked = false;
  let session = new AbortController();
  let checking;
  const timings = new Map();
  let lastReply;
  let tail = Promise.resolve();
  // Serialize state changes only. Neither provider writes nor callback HTTP
  // requests should block another listener from recording a message.
  function serial(fn) {
    const result = tail.then(fn);
    tail = result.catch(() => {});
    return result;
  }
  function active() {
    return !closed && !blocked && state.sub?.until > Date.now();
  }
  function status() {
    if (!active()) return { subscribed: false };
    return {
      subscribed: true,
      ...(state.sub.channel ? { channel: state.sub.channel } : {}),
      expires: new Date(state.sub.until).toISOString(),
      pending: state.queue.length,
      ...(lastReply ? { lastReply } : {}),
    };
  }
  // The local /status command reports only the latest turn in this DM.
  // An accepted webhook says nothing about when Dot will call reply.
  function activity(channel) {
    if (!active() || !channelOK(channel)) return;
    const queued = state.queue.findLast(
      (q) => q.event.data.channel === channel,
    );
    if (queued && !queued.write) return "sending";
    const row = queued ?? state.history.findLast((h) => h.channel === channel);
    if (!row || row.write === "sent") return;
    const elapsed = Date.now() - (row.time ?? Date.parse(row.event.timestamp));
    if (elapsed > 15 * 60_000) return;
    if (row.failed) return "failed";
    if (row.write) return "unconfirmed";
    return elapsed > 120_000 ? "slow" : "waiting";
  }
  // On an explicit switch, resolve the already verified host while the user
  // composes a message. Only the opt-in fallback has a cache. No idle polling.
  let warming;
  function warm() {
    if (transport || !allowCloudflareDns || !active() || warming) return;
    const signal = AbortSignal.any([session.signal, AbortSignal.timeout(5000)]);
    warming = resolveCallback(state.sub.url, signal, true)
      .catch(() => {})
      .finally(() => {
        warming = undefined;
      });
  }
  async function authorized(
    action,
    channel,
    message_id,
    subscriptionId = state.sub?.id,
  ) {
    if (closed || blocked) return false;
    try {
      return (
        (await authorize({
          action,
          channel: channel ?? undefined,
          message_id,
          subscriptionId,
        })) === true &&
        !closed &&
        !blocked
      );
    } catch {
      return false;
    }
  }
  async function commit(next) {
    try {
      await save(structuredClone(next));
    } catch {
      fail("STORE");
    }
    state = next;
  }
  function stopSession() {
    checking = undefined;
    timings.clear();
    lastReply = undefined;
    session.abort();
    session = new AbortController();
    clearTimeout(timer);
    clearImmediate(immediate);
  }
  async function clear(reason) {
    stopSession();
    blocked = true;
    const empty = blank(owner);
    // Notifications do not depend on a subscription. Do not lose their
    // write-ahead markers on a routine resubscribe or HTTP 410.
    if (reason !== "dot.revoked")
      empty.notices = state.notices.filter(
        (n) => n.time + NOTICE_TTL > Date.now(),
      );
    try {
      await commit(empty);
    } catch {
      audit("dot.revoke_storage_failed");
      throw Error("DOT_STORE");
    }
    blocked = false;
    schedule();
    audit(reason);
  }
  async function expire() {
    const now = Date.now();
    if (state.sub?.until <= now) return clear("dot.expired");
    let sub = state.sub;
    if (sub?.previous && sub.rotateUntil <= now) {
      sub = { ...sub };
      delete sub.previous;
      delete sub.rotateUntil;
    }
    const notices = state.notices.filter((n) => n.time + NOTICE_TTL > now);
    const history = state.history.filter((h) => h.time + DAY > now);
    if (
      sub !== state.sub ||
      notices.length !== state.notices.length ||
      history.length !== state.history.length
    )
      await commit({ ...state, sub, notices, history });
  }
  function schedule(minDelay = 0) {
    clearTimeout(timer);
    clearImmediate(immediate);
    if (closed || blocked || running) return;
    const due = Math.min(
      state.sub?.until ?? Infinity,
      state.sub?.rotateUntil ?? Infinity,
      state.queue[0]?.due ?? Infinity,
      (state.notices[0]?.time ?? Infinity) + NOTICE_TTL,
      (state.history[0]?.time ?? Infinity) + DAY,
    );
    if (!Number.isFinite(due)) return;
    // Yield after a durable enqueue without waiting for a Windows timer tick.
    const delay = Math.max(minDelay, due - Date.now());
    if (delay > 0) timer = setTimeout(pump, delay).unref();
    else immediate = setImmediate(pump).unref();
  }

  async function subscription(p, cancel) {
    const args = p.arguments ?? {};
    if (
      p.name !== EVENT ||
      p.delivery?.mode !== "webhook" ||
      !(
        exact(args, []) ||
        (exact(args, ["channel"]) && channelOK(args.channel))
      )
    )
      throw new RpcError();
    const channel = args.channel ?? null;
    let url;
    try {
      url = officialUrl(p.delivery.url).href;
    } catch {
      throw new RpcError();
    }
    const id = subId(owner, url, channel);
    const secret = p.delivery.secret;
    const request = await serial(async () => {
      if (closed || blocked) throw new RpcError(-32000, "Service unavailable");
      await expire();
      if (cancel) {
        if (checking?.id === id) {
          checking.cancel.abort();
          checking = undefined;
        }
        if (state.sub?.id === id) await clear("dot.unsubscribed");
        return;
      }
      if (state.sub && state.sub.id !== id)
        throw new RpcError(
          -32000,
          "A different subscription is already active",
        );
      if (p.ttlMs != null && (!Number.isSafeInteger(p.ttlMs) || p.ttlMs <= 0))
        throw new RpcError();
      try {
        signingKey(secret);
      } catch {
        throw new RpcError();
      }
      if (!(await authorized("subscribe", channel, undefined, id)))
        throw new RpcError(-32001, "Not authorized");
      if (checking) {
        if (
          checking.id === id &&
          checking.secret === secret &&
          checking.ttl === p.ttlMs
        )
          return checking;
        throw new RpcError(-32000, "Subscription change in progress");
      }
      const prev = state.sub;
      const change = {
        id,
        secret,
        ttl: p.ttlMs,
        cancel: new AbortController(),
      };
      checking = change;
      const signal = AbortSignal.any([
        session.signal,
        change.cancel.signal,
        AbortSignal.timeout(10000),
      ]);
      change.result = register(
        change,
        signal,
        !prev || prev.secret !== secret || Date.now() - prev.verified >= 300000,
      ).finally(() => {
        if (checking === change) checking = undefined;
      });
      return change;
    });
    return request?.result ?? {};

    async function register(change, signal, verify) {
      if (verify) {
        try {
          await verifyCallback({ id, url, secret }, signal, config);
        } catch (e) {
          if (checking !== change)
            throw new RpcError(-32000, "Subscription change cancelled");
          audit("dot.verification_failed");
          throw new RpcError(-32015, "CallbackEndpointError", {
            reason: e.message,
          });
        }
      }
      return serial(async () => {
        if (closed || blocked || signal.aborted || checking !== change)
          throw new RpcError(-32000, "Service unavailable");
        if (!(await authorized("subscribe", channel, undefined, id)))
          throw new RpcError(-32001, "Not authorized");
        const prev = state.sub;
        const next = { ...prev, id, url, channel, secret };
        if (verify) next.verified = Date.now();
        if (prev && prev.secret !== secret) {
          next.previous = prev.secret;
          next.rotateUntil = Date.now() + 30000;
        }
        next.until = Date.now() + Math.min(change.ttl ?? DAY, DAY);
        await commit({ ...state, sub: next });
        schedule();
        audit(prev ? "dot.refreshed" : "dot.subscribed");
        return {
          id,
          refreshBefore: new Date(next.until).toISOString(),
          cursor: null,
          truncated: false,
        };
      });
    }
  }

  // Resolve only after queuing durably. This does not assert ChatGPT has
  // processed anything. The owner supplies a globally unique random message_id.
  async function publish(input, context = "") {
    if (!validData(input) || !contextOK(context)) fail("INVALID_MESSAGE");
    const data = {
      message_id: input.message_id,
      channel: input.channel,
      text: input.text,
    };
    return serial(async () => {
      if (!active()) fail("NO_SUBSCRIPTION");
      if (state.sub.channel && state.sub.channel !== data.channel)
        fail("CHANNEL_MISMATCH");
      if (!(await authorized("publish", data.channel, data.message_id)))
        fail("DENIED");
      if (!active()) fail("NO_SUBSCRIPTION");
      const old = state.history.find((h) => h.id === data.message_id);
      const queued = state.queue.find(
        (q) => q.event.data.message_id === data.message_id,
      );
      if (old || queued) {
        if ((old?.hash ?? digest(queued.event.data)) !== digest(data))
          fail("ID_CONFLICT");
        if (old?.failed) fail("DELIVERY_FAILED");
        return {
          duplicate: true,
          eventId: old?.eventId ?? queued.event.eventId,
        };
      }
      if (state.queue.length >= MAX_QUEUE) fail("QUEUE_FULL");
      // Only the local binding can issue a routing reference. Preserve this
      // event verbatim across retries, including events queued before upgrade.
      if (deliveryRoutes) {
        const route = deliveryRoutes.issue(data.channel);
        if (!routeOK(route)) fail("INVALID_ROUTE");
        data.delivery_route = route;
      }
      const event = {
        eventId: eventId(),
        name: EVENT,
        timestamp: new Date().toISOString(),
        data,
        cursor: null,
      };
      // context (Weixin context_token or QQ msg_id) is LOCAL ONLY. Never
      // place it in the signed webhook, tool result, log or authorization hook.
      await commit({
        ...state,
        queue: [
          ...state.queue,
          { event, context, attempts: 0, due: Date.now() },
        ],
      });
      if (timings.size >= HISTORY) timings.delete(timings.keys().next().value);
      timings.set(event.eventId, { start: Date.parse(event.timestamp) });
      schedule();
      return { duplicate: false, eventId: event.eventId };
    });
  }
  async function finish(entry, failed) {
    const { event } = entry;
    const timing = timings.get(event.eventId);
    if (failed) timings.delete(event.eventId);
    else if (timing) timing.accepted = Date.now();
    const receipt = {
      id: event.data.message_id,
      channel: event.data.channel,
      hash: digest(event.data),
      time: Date.now(),
      eventId: event.eventId,
      failed,
      write: entry.write ?? null,
      context: failed ? "" : entry.context,
    };
    await commit({
      ...state,
      queue: state.queue.slice(1),
      history: [...state.history.slice(1 - HISTORY), receipt],
    });
  }
  async function prepare() {
    if (closed || blocked) return;
    await expire();
    const head = state.queue[0];
    if (!active() || !head || head.due > Date.now()) return;
    if (head.write) return finish(head, false);
    const { channel, message_id } = head.event.data;
    if (
      head.attempts >= ATTEMPTS ||
      !(await authorized("deliver", channel, message_id))
    ) {
      if (closed || blocked) return;
      await finish(head, true);
      audit("dot.delivery_dropped");
      return;
    }
    const attempts = head.attempts + 1;
    const entry = {
      ...head,
      attempts,
      due: Date.now() + 1100 * 2 ** (attempts - 1),
    };
    await commit({ ...state, queue: [entry, ...state.queue.slice(1)] });
    if (!active()) return;
    const signal = AbortSignal.any([
      session.signal,
      AbortSignal.timeout(
        Math.max(1, Math.min(10000, state.sub.until - Date.now())),
      ),
    ]);
    return { entry, sub: state.sub, signal };
  }
  async function pump() {
    if (closed || blocked || running) return;
    running = true;
    let pause = 0;
    try {
      const work = await serial(prepare);
      if (!work) return;
      const { entry, sub, signal } = work;
      const http = await postEvent(sub, entry.event, signal, config);
      await serial(async () => {
        const head = state.queue[0];
        if (closed || blocked || head?.event.eventId !== entry.event.eventId)
          return;
        if (http === 410) return clear("dot.gone");
        const ok = Boolean(head.write) || (http >= 200 && http < 300);
        const transient =
          http === 0 || http === 408 || http === 429 || http >= 500;
        const retry = !ok && transient && head.attempts < ATTEMPTS;
        if (!retry) await finish(head, !ok);
        audit(ok ? "dot.accepted" : retry ? "dot.retry" : "dot.failed", {
          http,
          attempt: head.attempts,
        });
      });
    } catch {
      pause = 5000;
      audit("dot.storage_failed");
    } finally {
      running = false;
      schedule(pause);
    }
  }

  // A write is reserved durably before touching IM. An unconfirmed receipt is
  // terminal too: on restart neither the tool nor another callback can resend.
  async function call(name, args) {
    const called = Date.now();
    const work = await serial(async () => {
      if (closed || blocked) fail("DENIED");
      await expire();
      const prior =
        name === "reply"
          ? state.history.find((h) => h.id === args.message_id)
          : null;
      // A response may arrive before the receiver finishes acknowledging POST.
      const inFlight =
        name === "reply"
          ? state.queue.find(
              (q) =>
                q.attempts > 0 && q.event.data.message_id === args.message_id,
            )
          : null;
      const channel =
        name === "notify" && deliveryRoutes
          ? deliveryRoutes.resolve({ channel: args.channel, route: args.route })
          : (args.channel ?? prior?.channel ?? inFlight?.event.data.channel);
      if (
        name === "notify" &&
        (!channelOK(channel) ||
          (args.channel !== undefined && channel !== args.channel))
      )
        fail("INVALID_ROUTE");
      if (
        name === "reply" &&
        (!active() || (!prior && !inFlight) || prior?.failed)
      )
        fail("UNKNOWN_MESSAGE");
      if (!(await authorized(name, channel, args.message_id))) fail("DENIED");
      const signal = AbortSignal.any([
        session.signal,
        AbortSignal.timeout(30000),
      ]);
      if (name === "status") return { signal, channel };
      const key = hash([
        owner,
        name,
        ...(name === "reply"
          ? [args.message_id]
          : [channel, args.text.trim().normalize("NFC")]),
      ]);
      const previous =
        prior ?? inFlight ?? state.notices.find((n) => n.key === key);
      if (previous?.write === "sent") return null;
      if (previous?.write === "reserved") fail("DELIVERY_UNCONFIRMED");
      if (name === "reply" && !active()) fail("NO_SUBSCRIPTION");
      const context = previous?.context ?? "";
      const now = Date.now();
      const event = prior?.eventId ?? inFlight?.event.eventId;
      if (name === "notify") {
        if (state.notices.length >= HISTORY) fail("TOO_MANY_NOTICES");
        await commit({
          ...state,
          notices: [...state.notices, { key, time: now, write: "reserved" }],
        });
      } else {
        await markReply(event, "reserved");
      }
      schedule();
      return { signal, channel, context, event, key, now };
    });
    if (!work) return { duplicate: true };
    const { signal, channel, context = "", event, key, now } = work;
    signal.throwIfAborted();
    if (name === "reply" && !active()) fail("NO_SUBSCRIPTION");
    const idempotencyKey = name === "notify" ? key + "." + now : (key ?? "");
    // Routing references stop here. Authorization, de-duplication and the
    // provider all see only the resolved destination, never the reference.
    const outbound = name === "notify" ? { channel, text: args.text } : args;
    const out = await execute(name, outbound, {
      idempotencyKey,
      signal,
      channel,
      context,
    });
    signal.throwIfAborted();
    if (name === "status") return out;
    if (out === false || out?.ok === false) fail("DELIVERY_UNCONFIRMED");
    await serial(async () => {
      // Never resurrect state after shutdown, revocation or replacement.
      signal.throwIfAborted();
      if (name === "reply") {
        await markReply(event, "sent");
        const timing = timings.get(event);
        timings.delete(event);
        if (timing) {
          const end = Date.now();
          const ack = Math.min(called, timing.accepted ?? called);
          lastReply = {
            channel,
            dispatchMs: Math.max(0, ack - timing.start),
            waitMs: Math.max(0, called - ack),
            sendMs: Math.max(0, end - called),
          };
        }
        return;
      }
      const notices = state.notices.map((n) =>
        n.key === key && n.time === now ? { ...n, write: "sent" } : n,
      );
      await commit({ ...state, notices });
    });
    // Write handlers may return provider metadata. Never echo that into MCP.
    return { sent: true };
  }

  // During a slow IM send the event may move from the queue into history.
  function markReply(event, write) {
    const update = (item) =>
      (item.eventId ?? item.event?.eventId) === event
        ? { ...item, context: "", write }
        : item;
    return commit({
      ...state,
      history: state.history.map(update),
      queue: state.queue.map(update),
    });
  }
  await expire();
  schedule();
  return {
    ...mcpTransport({
      subscription,
      call,
      routed: !!deliveryRoutes,
      available: () => !closed && !blocked,
    }),
    publish,
    status,
    activity,
    warm,
    async revoke() {
      blocked = true;
      stopSession();
      await serial(() => clear("dot.revoked"));
    },
    async close() {
      closed = true;
      stopSession();
      await tail;
    },
  };
}
