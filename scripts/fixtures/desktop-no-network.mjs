// Test-process-only preload: exercise the real CLI listener with no provider traffic.
globalThis.fetch = async (_url, init) => {
  if (process.env.TERNPOST_FIXTURE_REVOKED === "1")
    return new Response("{}", { status: 401 });
  const signal = init?.signal;
  return new Promise((_, reject) => {
    const stop = () => {
      clearTimeout(deadline);
      reject(new DOMException("Cancelled", "AbortError"));
    };
    const deadline = setTimeout(stop, 60000);
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
};
