// One non-blocking indicator per owner DM. No background polling, disk state,
// provider errors in logs or access to the user's text. Group routes do not
// receive this interface. A short turn never reaches the network.
const delay = 650;
const timeout = 2500;
const noop = () => {};

function indicator({ pulse, cancel, interval }) {
  const tasks = new Set();
  let timer,
    request,
    closed = false;
  function schedule(ms) {
    if (closed || timer || request || !tasks.size) return;
    timer = setTimeout(refresh, ms);
    timer.unref?.();
  }
  async function refresh() {
    timer = undefined;
    if (closed || !tasks.size) return;
    // The newest QQ message gives the freshest reply window. Stop an
    // indicator on provider failure, leaving the normal answer unaffected.
    const task = [...tasks].at(-1);
    if (!interval && task.pulsed) return;
    task.pulsed = true;
    // A QQ pulse can consume sequence 4 even if its response is lost.
    if (!interval) task.done.usedReply = true;
    request = new AbortController();
    try {
      await pulse(task, request.signal);
    } catch {
      if (!request.signal.aborted) stopAll();
    } finally {
      request = undefined;
      if (interval) schedule(tasks.has(task) ? interval : delay);
      else if (![...tasks].at(-1)?.pulsed) schedule(delay);
    }
  }
  function stopAll() {
    for (const task of tasks) task.done();
  }
  function start(context, signal, maxMs = 120000) {
    if (
      closed ||
      signal?.aborted ||
      typeof context !== "string" ||
      !context.trim() ||
      context.length > 4096 ||
      !Number.isFinite(maxMs) ||
      maxMs <= delay ||
      tasks.size >= 32
    )
      return noop;
    const task = { context, done };
    const deadline = setTimeout(done, Math.min(maxMs, 10_800_000));
    deadline.unref?.();
    function done() {
      if (!tasks.delete(task)) return;
      clearTimeout(deadline);
      signal?.removeEventListener("abort", done);
      if (tasks.size) return;
      clearTimeout(timer);
      timer = undefined;
      request?.abort();
      cancel?.();
    }
    tasks.add(task);
    signal?.addEventListener("abort", done, { once: true });
    schedule(delay);
    return done;
  }
  return {
    start,
    stop(context) {
      for (const task of tasks)
        if (task.context === context) return task.done();
    },
    close() {
      closed = true;
      stopAll();
    },
  };
}

// Tencent QQ Bot SDK: sendInputNotify is C2C-only. It has a TTL, not a
// separate cancel API. Only send once. Reserve msg_seq 1..3 for the answer.
export function qqTyping(post, dm) {
  if (!/^\/users\/[^/?#]+$/.test(dm)) throw Error("Expected a QQ DM.");
  return indicator({
    pulse(task, signal) {
      return post(
        dm + "/messages",
        {
          msg_type: 6,
          input_notify: { input_type: 1, input_second: 60 },
          msg_id: task.context,
          msg_seq: 4,
        },
        timeout,
        signal,
      );
    },
  });
}

// Tencent iLink getconfig issues a per-user ticket. Cache only on this
// bound service, never in the persisted chat state or the Dot event.
export function weixinTyping(call, owner) {
  let ticket,
    expires = 0,
    shown;
  function send(status, value, signal) {
    return call(
      "sendtyping",
      { ilink_user_id: owner, typing_ticket: value, status },
      signal,
      timeout,
    );
  }
  const typing = indicator({
    interval: 5000,
    async pulse({ context }, signal) {
      if (!ticket || Date.now() >= expires) {
        const result = await call(
          "getconfig",
          { ilink_user_id: owner, context_token: context },
          signal,
          timeout,
        );
        signal.throwIfAborted();
        const value = result?.typing_ticket;
        if (typeof value !== "string" || !value.trim() || value.length > 8192)
          throw Error("Typing unavailable.");
        ticket = value;
        expires = Date.now() + 3600000;
      }
      shown = ticket;
      try {
        await send(1, ticket, signal);
      } catch (error) {
        if (!signal.aborted) ticket = undefined;
        throw error;
      }
    },
    cancel() {
      if (!shown) return;
      const value = shown;
      shown = undefined;
      // A canceled task signal cannot be reused for the last stop request.
      Promise.resolve()
        .then(() => send(2, value, AbortSignal.timeout(timeout)))
        .catch(noop);
    },
  });
  return {
    ...typing,
    close() {
      typing.close();
      ticket = undefined;
    },
  };
}
