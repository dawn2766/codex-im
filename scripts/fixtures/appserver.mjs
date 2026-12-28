// Deterministic peer over actual OS pipes. No real Codex threads or network.
import { createInterface } from "node:readline";
const id = "11111111-2222-3333-4444-555555555555",
  send = (x) => console.log(JSON.stringify(x));
let sandbox = "read-only",
  cwd = process.cwd(),
  mode = "",
  turn = "t1",
  denied = false;
for await (const l of createInterface({ input: process.stdin })) {
  const m = JSON.parse(l),
    ok = (result) => send({ id: m.id, result });
  if (m.id === 999 && !m.method) {
    denied = m.result?.decision === "decline";
    continue;
  }
  switch (m.method) {
    case "initialize":
      ok({ userAgent: "fixture" });
      break;
    case "thread/start":
      sandbox = m.params.sandbox;
      if (!["read-only", "workspace-write"].includes(sandbox)) process.exit(2);
      cwd = m.params.cwd;
      ok({ thread: { id, cwd } });
      break;
    case "thread/read":
      ok({ thread: { id, cwd, status: { type: "idle" } } });
      break;
    case "thread/resume":
      ok({ thread: { id, cwd } });
      break;
    case "turn/start": {
      const p = m.params.sandboxPolicy;
      if (
        p?.networkAccess !== false ||
        p.type !==
          (sandbox === "workspace-write" ? "workspaceWrite" : "readOnly") ||
        m.params.approvalPolicy !== "on-request"
      )
        process.exit(3);
      if (
        p.type === "workspaceWrite" &&
        (p.writableRoots.length !== 1 ||
          p.writableRoots[0] !== cwd ||
          !p.excludeTmpdirEnvVar ||
          !p.excludeSlashTmp)
      )
        process.exit(4);
      mode = m.params.input[0].text;
      if (mode === "disconnect") process.exit(0);
      const event = (method, params) =>
        send({ method, params: { threadId: id, ...params } });
      event("item/completed", {
        turnId: "wrong-turn",
        item: { type: "agentMessage", text: "wrong!" },
      });
      event("item/completed", {
        turnId: turn,
        item: { type: "agentMessage", phase: "commentary", text: "not final!" },
      });
      event("item/completed", {
        turnId: turn,
        item: {
          type: "agentMessage",
          phase: "final_answer",
          text: mode === "approval" ? "denied=" + denied : "Final: " + mode,
        },
      });
      const finish = () =>
        event("turn/completed", {
          turn: {
            id: turn,
            status: mode === "fail" ? "failed" : "completed",
            items: [],
          },
        });
      if (mode === "early") finish();
      ok({ turn: { id: turn } });
      send({
        id: 999,
        method: "item/commandExecution/requestApproval",
        params: { threadId: id, turnId: turn },
      });
      if (!["early", "hang"].includes(mode)) finish();
      break;
    }
    case "turn/interrupt":
      ok({});
      break;
  }
}
