import { PLUGIN_MANIFEST_VERSION, PLUGIN_PROTOCOL_MAJOR, type PluginManifest } from "@hikoo-core/ai-law-contracts";

export const PLUGIN_ID = "hikoo.echoes-of-ai";
export const PLUGIN_NAME = "AI的回响 · Echoes of AI";


export const PLUGIN_MANIFEST: PluginManifest = {
  manifestVersion: PLUGIN_MANIFEST_VERSION,
  protocolMajor: PLUGIN_PROTOCOL_MAJOR,
  id: PLUGIN_ID,
  name: PLUGIN_NAME,
  version: "0.1.0-beta.1",
  kind: "composite",
  description: "Session history archive, full-text search, continuation, handoff, and workspace-scoped context reads.",
  platforms: ["any"],
  privileges: ["sessions-archive", "harness", "avatar"],
  capabilities: [{ name: "sessions.archive", version: 1 }],
  entry: { module: "./dist/index.js" },
  ui: { entry: "ui/index.html", title: PLUGIN_NAME, modes: ["embedded", "standalone"] },
};
