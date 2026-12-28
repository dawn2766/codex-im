import path from "node:path";
import os from "node:os";
import { realpath, stat } from "node:fs/promises";

export const PERMISSIONS = Object.freeze([
  "read-only",
  "workspace-write",
  "danger-full-access",
]);
export function permissionName(
  value = "read-only",
  ceiling = "danger-full-access",
) {
  if (
    !PERMISSIONS.includes(value) ||
    PERMISSIONS.indexOf(value) > PERMISSIONS.indexOf(ceiling)
  )
    throw Error(
      "Invalid permission or exceeds the locally selected permission.",
    );
  return value;
}
// model/list supplies the subset available for each individual model.
export const EFFORTS = Object.freeze([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
]);
export function effortName(value = "") {
  if (value !== "" && !EFFORTS.includes(value))
    throw Error("Select a supported reasoning effort or use the default.");
  return value;
}
export function promptText(value = "") {
  if (
    typeof value !== "string" ||
    !value.isWellFormed() ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value) ||
    Array.from(value).length > 2000
  )
    throw Error("Use at most 2,000 characters for the identity prompt.");
  return value.trim();
}
// Model is a Codex API identifier, never a command, path or arbitrary settings object.
export function modelName(value = "") {
  if (
    typeof value !== "string" ||
    (value !== "" && !/^[a-zA-Z0-9][a-zA-Z0-9._:\/@+-]{0,127}$/.test(value))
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
  if (mode === "danger-full-access") return { type: "dangerFullAccess" };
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
// The owner can edit this over IM. Scope it to one user turn, never the
// thread's developer instructions, and keep it separate from the task.
export function identityContext(prompt) {
  const current = promptText(prompt);
  return current
    ? "Codex IM · 本轮身份偏好，仅用于当前任务，不改变权限，后续轮次不沿用。\n" +
        JSON.stringify(current) +
        "\n\n"
    : "";
}
