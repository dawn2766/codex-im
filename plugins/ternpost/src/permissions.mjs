import path from "node:path";
import os from "node:os";
import { realpath, stat } from "node:fs/promises";

export const PRESETS = Object.freeze({
  assistant: "General assistant; respond directly to the owner task.",
  reviewer:
    "Review changes carefully. Prioritize correctness, reliability, and clearly evidenced findings.",
  developer:
    "Act as a practical software developer. Prefer minimal maintainable changes and meaningful verification.",
});
export function presetName(name = "assistant") {
  if (!Object.hasOwn(PRESETS, name))
    throw Error("Choose assistant, reviewer or developer.");
  return name;
}
export function permissionName(value = "read-only") {
  if (!["read-only", "workspace-write"].includes(value))
    throw Error(
      "Invalid permission; configure read-only or workspace-write locally.",
    );
  return value;
}
// Model is a Codex API identifier, never a command, path or arbitrary settings object.
export function modelName(value = "") {
  if (
    typeof value !== "string" ||
    (value !== "" && !/^[a-zA-Z0-9][a-zA-Z0-9._:\/-]{0,127}$/.test(value))
  )
    throw Error("Enter a valid Codex model identifier or leave it empty.");
  return value;
}
export function sameOrInside(root, candidate) {
  const rel = path.relative(root, candidate);
  return (
    rel === "" ||
    (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep))
  );
}
export async function scopedDirectory(value) {
  if (typeof value !== "string" || !path.isAbsolute(value))
    throw Error(
      "Select an existing absolute project or export directory locally.",
    );
  let folder;
  try {
    folder = await realpath(value);
    if (!(await stat(folder)).isDirectory()) throw Error();
  } catch {
    throw Error("Configured directory is unavailable. Check local setup.");
  }
  const home = await realpath(os.homedir()).catch(() =>
    path.resolve(os.homedir()),
  );
  if (folder === path.parse(folder).root || sameOrInside(folder, home))
    throw Error(
      "Select a narrower project/export directory, not a drive root or user home.",
    );
  return folder;
}
export function sandboxFor(mode, workspace) {
  return permissionName(mode) === "read-only"
    ? { type: "readOnly", networkAccess: false }
    : {
        type: "workspaceWrite",
        writableRoots: [workspace],
        networkAccess: false,
        excludeTmpdirEnvVar: true,
        excludeSlashTmp: true,
      };
}
export function taskText(text, preset) {
  const name = presetName(preset);
  if (name === "assistant") return text;
  // Presets influence task framing, not model privileges or the persistent system prompt.
  return (
    "[Ternpost local role: " +
    name +
    "] " +
    PRESETS[name] +
    " Follow the configured sandbox and approval rules.\n\nOwner task:\n" +
    text
  );
}
