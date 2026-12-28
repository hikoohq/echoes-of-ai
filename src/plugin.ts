import { isDeepStrictEqual } from "node:util";
import { MAX_WORKSPACE_CLONED_PATHS, registerErrorRefs, type HistorianFeatureMode, type PluginModule } from "@hikoo-core/ai-law-contracts";
import { resolveHikooHome } from "@hikoo-core/ai-scroll-spec";
import { nonEmptyStringSchema, hikooIdSchema, z } from "@hikoo-core/ai-tide-core";
import { definePlugin, rpcMethod } from "@hikoo-core/ai-tide-core/plugin";
import { EchoesArchive, RELAY_PLUGIN } from "./archive.js";
import type { EchoesAutoIndexOptions } from "./auto-indexer.js";
import { PLUGIN_MANIFEST } from "./contract.js";
import { PLUGIN_ERROR_REGISTRY } from "./error-registry.js";
import { EchoesHandoff } from "./handoff.js";
import {
  defaultHistorianIdentitySchema, distillSchema, EchoesHistorian, enqueueHistorianSchema, historianConfigSchema, jobSchema,
  historianSourcesInputSchema, knowledgeListSchema, knowledgeReadSchema, knowledgeSaveSchema,
} from "./historian.js";
import { EchoesStore } from "./store.js";
import {
  continueInputSchema,
  handoffExecuteInputSchema,
  handoffPreviewInputSchema,
  handoffToRelayInputSchema,
  historyInputSchema,
  indexClearInputSchema,
  indexSyncInputSchema,
  listInputSchema,
  metaUpdateSchema,
  readMemberContextInputSchema,
  searchInputSchema,
  searchWorkspaceInputSchema,
  sourcesPatchSchema,
} from "./types.js";

registerErrorRefs(PLUGIN_ERROR_REGISTRY);

const OWN_UI_FORBIDDEN = "Echoes controls require the host or their own window.";
const WRITTEN_PLUGIN_ACCESS = {
  kind: "plugin" as const,
  allowPlugins: ["hikoo.as-ai-has-written"],
};
const WORKSPACE_READ_FORBIDDEN = "Workspace member context requires the host or official project-group plugin.";

export const createEchoesOfAiPlugin = (
  { historianMode, autoIndex = {} }: { historianMode?: HistorianFeatureMode; autoIndex?: EchoesAutoIndexOptions | false } = {},
): PluginModule => definePlugin(PLUGIN_MANIFEST, async (context, kit) => {
  const homeDir = resolveHikooHome(context.homeDir);
  const store = new EchoesStore(
    homeDir,
    (id, tags) => context.host.callCapability<string[]>("hikoo.core", "tags.set", { kind: "session", id, tags }, { pluginId: "vortex.core" }),
    context.logger,
  );
  const warnSources = (error: unknown) => context.logger.warn("Could not read session sources.", { error: String(error) });
  let sourceSnapshot = await store.readSources().catch((error) => { warnSources(error); return undefined; });
  const write = <T>(operation: () => Promise<T>) => kit.queue.run("archive", operation);
  const archive = new EchoesArchive(homeDir, context.host, store, {
    autoIndex,
    write,
    changed: (event) => kit.events.emit("changed", event),
    onError: (error) => context.logger.warn("Background session indexing failed.", { error: String(error) }),
  });
  const { indexer } = archive;
  const historian = new EchoesHistorian(archive, event => kit.events.emit("changed", event), historianMode);
  const sessionChanged = (recordId?: string) => {
    if (recordId) indexer.markDirty(`rec:${recordId}`);
    else indexer.request();
  };
  const handoff = new EchoesHandoff(
    context.host, archive, (event) => {
      sessionChanged(event.recordId);
      kit.events.emit("changed", event);
    },
    async (from, to) => {
      await indexer.mutate("migrate", () => store.migrateNativeEntry(from, to));
      indexer.markDirty(to);
    },
  );

  kit.events.onTopic(`${RELAY_PLUGIN}.changed`, (payload) => {
    const event = payload as Record<string, unknown> | undefined;
    if (event?.listPrefsChanged && !Object.entries(event).some(([key, value]) => key !== "listPrefsChanged" && key.endsWith("Changed") && value === true)) return;
    indexer.request();
  });
  kit.events.onTopic("opendata.changed", (payload) => {
    const event = payload as { kind?: string; id?: string; recordId?: string } | undefined;
    if (event?.kind === "echoes" && event.id === "sources") {
      void indexer.mutate("sources", () => store.readSources(), (sources) => {
        if (isDeepStrictEqual(sources, sourceSnapshot)) return false;
        sourceSnapshot = sources;
        return true;
      }).catch(warnSources);
    } else if (event?.kind === "session") {
      sessionChanged(event.recordId);
    } else if (event?.kind === "workspace" || event?.kind === "harness") {
      indexer.request();
    }
  });
  kit.events.onTopic("harness.session.event", (payload) => {
    const event = payload as { event?: { type?: string } } | undefined;
    if (event?.event?.type === "turn-completed" || event?.event?.type === "session-closed") indexer.request();
  });

  kit.onDispose(() => handoff.dispose());
  kit.onDispose(() => historian.dispose());
  kit.onDispose(() => indexer.dispose());
  indexer.start();

  return {
    methods: kit.rpc({
      "echoes.catalog": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        handler: () => archive.catalog(),
      }),
      "echoes.list": rpcMethod({
        access: { kind: "plugin", allowPlugins: WRITTEN_PLUGIN_ACCESS.allowPlugins, allowOwnUi: true },
        input: listInputSchema,
        handler: (p) => archive.list(p),
      }),
      "echoes.history": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: historyInputSchema,
        handler: (p) => archive.history(p),
      }),
      "echoes.meta.update": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: metaUpdateSchema,
        handler: (p) => write(async () => {
          const entry = await store.updateMeta(p.echoKey, { tags: p.tags, note: p.note });
          kit.events.emit("changed", { echoKey: p.echoKey });
          return { echoKey: p.echoKey, meta: entry };
        }),
      }),
      "echoes.sources.get": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        handler: () => store.readSources(),
      }),
      "echoes.sources.set": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: sourcesPatchSchema,
        handler: (p) => indexer.mutate("sources", async () => {
          const sources = await store.writeSources(p);
          sourceSnapshot = sources;
          return sources;
        }),
      }),
      "echoes.sources.status": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        handler: () => archive.sourcesStatus(),
      }),
      "echoes.search": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: searchInputSchema,
        handler: (p) => archive.search(p),
      }),
      "echoes.index.sync": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: indexSyncInputSchema,
        handler: (p) => archive.syncIndex(p),
      }),
      "echoes.index.clear": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: indexClearInputSchema,
        handler: (p) => indexer.mutate("clear", () => store.clearIndex(p)),
      }),
      "echoes.continue": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: continueInputSchema,
        handler: async (p) => {
          const result = await handoff.continueSession(p);
          if (!result.started || result.mode === "attached") {
            sessionChanged(result.recordId);
            kit.events.emit("changed", { sessionChanged: true, recordId: result.recordId });
          }
          return result;
        },
      }),
      "echoes.handoff.preview": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: handoffPreviewInputSchema,
        handler: (p) => handoff.previewHandoff(p),
      }),
      "echoes.handoff.execute": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: handoffExecuteInputSchema,
        handler: (p) => handoff.executeHandoff(p),
      }),
      "echoes.handoff.toRelay": rpcMethod({
        access: "ownUi", forbiddenMessage: OWN_UI_FORBIDDEN, input: handoffToRelayInputSchema,
        handler: async (p) => {
          const result = await handoff.handoffToRelay(p);
          indexer.request();
          return result;
        },
      }),
      "echoes.workspaces.quickCreate": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: z.strictObject({
          name: nonEmptyStringSchema,
          rootPath: z.string().optional(),
          id: hikooIdSchema.optional(),
          tags: z.array(z.string()).max(32).optional(),
          targets: z.array(z.strictObject({ sourcePath: nonEmptyStringSchema, targetName: hikooIdSchema.optional() })).max(MAX_WORKSPACE_CLONED_PATHS).optional(),
          targetMode: z.enum(["isolated-copy", "in-place"]).optional(),
          storageParentDir: nonEmptyStringSchema.optional(),
        }),
        handler: (p) => context.host.callCapability("groups", "workspaces.quickCreate", p, { pluginId: RELAY_PLUGIN }),
      }),
      "echoes.workspaces.inspectTargets": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: z.strictObject({
          paths: z.array(z.string()).max(MAX_WORKSPACE_CLONED_PATHS),
          mode: z.enum(["isolated-copy", "in-place"]).optional(),
          storageParentDir: z.string().optional(),
        }),
        handler: (p) => context.host.callCapability("groups", "workspaces.inspectTargets", p, { pluginId: RELAY_PLUGIN }),
      }),
      "echoes.workspaces.setArchived": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: z.strictObject({
          workspaceId: hikooIdSchema,
          archived: z.boolean(),
        }),
        handler: (p) => context.host.callCapability("groups", "workspaces.setArchived", p, { pluginId: RELAY_PLUGIN }),
      }),
      "echoes.historian.distill": rpcMethod({
        access: "ownUi",
        input: distillSchema,
        handler: p => historian.distill(p),
      }),
      "echoes.historian.jobGet": rpcMethod({
        access: "ownUi",
        input: jobSchema,
        handler: p => historian.jobGet(p),
      }),
      "echoes.historian.jobCancel": rpcMethod({
        access: "ownUi",
        input: jobSchema,
        handler: p => historian.jobCancel(p),
      }),
      "echoes.historian.configGet": rpcMethod({ access: "ownUi", input: historianConfigSchema, handler: p => historian.configGet(p) }),
      "echoes.historian.setDefaultIdentity": rpcMethod({
        access: "ownUi", input: defaultHistorianIdentitySchema, handler: p => historian.setDefaultIdentity(p),
      }),
      "echoes.historian.enqueue": rpcMethod({ access: "ownUi", input: enqueueHistorianSchema, handler: p => historian.enqueue(p) }),
      "echoes.historian.collectSources": rpcMethod({
        access: WRITTEN_PLUGIN_ACCESS,
        input: historianSourcesInputSchema,
        handler: p => historian.collectSources(p),
      }),
      "echoes.knowledge.list": rpcMethod({
        access: "ownUi",
        input: knowledgeListSchema,
        handler: p => historian.list(p),
      }),
      "echoes.knowledge.read": rpcMethod({
        access: "ownUi",
        input: knowledgeReadSchema,
        handler: p => historian.read(p),
      }),
      "echoes.knowledge.save": rpcMethod({
        access: "ownUi",
        input: knowledgeSaveSchema,
        handler: p => historian.save(p),
      }),
      "echoes.readMemberContext": rpcMethod({
        access: WRITTEN_PLUGIN_ACCESS,
        forbiddenMessage: WORKSPACE_READ_FORBIDDEN,
        input: readMemberContextInputSchema,
        handler: (p) => archive.readMemberContext(p),
      }),
      "echoes.searchWorkspace": rpcMethod({
        access: WRITTEN_PLUGIN_ACCESS,
        forbiddenMessage: WORKSPACE_READ_FORBIDDEN,
        input: searchWorkspaceInputSchema,
        handler: (p) => archive.searchWorkspace(p),
      }),
    }),
  };
});

export const echoesOfAiPlugin = createEchoesOfAiPlugin();
export default echoesOfAiPlugin;
