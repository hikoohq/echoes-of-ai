import { registerErrorRefs, type HistorianFeatureMode, type PluginModule } from "@hikoo-core/ai-law-contracts";
import { resolveHikooHome } from "@hikoo-core/ai-scroll-spec";
import { definePlugin, rpcMethod } from "@hikoo-core/ai-tide-core/plugin";
import { EchoesArchive } from "./archive.js";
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
  { historianMode }: { historianMode?: HistorianFeatureMode } = {},
): PluginModule => definePlugin(PLUGIN_MANIFEST, (context, kit) => {
  const homeDir = resolveHikooHome(context.homeDir);
  const store = new EchoesStore(
    homeDir,
    (id, tags) => context.host.callCapability<string[]>("hikoo.core", "tags.set", { kind: "session", id, tags }, { pluginId: "vortex.core" }),
    context.logger,
  );
  const archive = new EchoesArchive(homeDir, context.host, store);
  const historian = new EchoesHistorian(archive, event => kit.events.emit("changed", event), historianMode);
  const write = <T>(operation: () => Promise<T>) => kit.queue.run("archive", operation);
  const handoff = new EchoesHandoff(
    context.host, archive, event => kit.events.emit("changed", event),
    (from, to) => write(() => store.migrateNativeEntry(from, to)),
  );

  kit.onDispose(() => handoff.dispose());
  kit.onDispose(() => historian.dispose());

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
        handler: (p) => write(async () => {
          const sources = await store.writeSources(p);
          kit.events.emit("changed", { sourcesChanged: true });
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
        handler: (p) => write(async () => {
          const result = await archive.syncIndex(p);
          kit.events.emit("changed", { indexChanged: true });
          return result;
        }),
      }),
      "echoes.index.clear": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: indexClearInputSchema,
        handler: (p) => write(async () => {
          const result = await store.clearIndex(p);
          kit.events.emit("changed", { indexChanged: true });
          return result;
        }),
      }),
      "echoes.continue": rpcMethod({
        access: "ownUi",
        forbiddenMessage: OWN_UI_FORBIDDEN,
        input: continueInputSchema,
        handler: async (p) => {
          const result = await handoff.continueSession(p);
          if (!result.started) kit.events.emit("changed", { sessionChanged: true, recordId: result.recordId });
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
        handler: (p) => handoff.handoffToRelay(p),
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
