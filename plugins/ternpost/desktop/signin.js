(async () => {
  const ticket = location.hash.slice(1);
  if (!ticket) return;
  history.replaceState(null, "", location.pathname);
  const notice = document.getElementById("notice");
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) return;
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Ternpost": "1" },
      body: JSON.stringify({ ticket }),
    });
    if (response.ok) {
      const { csrf } = await response.json();
      if (!/^[A-Za-z0-9_-]{43}$/.test(csrf)) throw Error();
      sessionStorage.setItem("ternpost.csrf", csrf);
      location.replace("/");
      return;
    }
  } catch {}
  notice.textContent =
    "入口已过期，请重新双击 Ternpost 快捷方式。This link has expired. Reopen Ternpost from its shortcut.";
})();
