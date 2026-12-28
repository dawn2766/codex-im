import manifest from "../.codex-plugin/plugin.json" with { type: "json" };
// Match the installed native plugin, even when its parent is not a source checkout.
export const version = manifest.version;
