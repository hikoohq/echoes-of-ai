import { lstat, mkdir, realpath } from "node:fs/promises";
import {
  failedPrecondition, HISTORIAN_COMING_SOON_CODE, invalidArgument, isHistorianFeatureEnabled, isVortexError, notFound,
  type HistorianFeatureMode, type HistorianJobSnapshot, type HistorianJobStarted, type HistorianSource, type WorkspaceHistorianConfig,
} from "@hikoo-core/ai-law-contracts";
import {
  globalKnowledgeDir, isMarkdownPath, KnowledgeBase, patchGlobalHistorianConfig, readGlobalHistorianConfigWithDiagnostic,
  readResource, readWorkspaceFile, resolveEffectiveHistorianConfig, type WorkspaceEntry,
} from "@hikoo-core/ai-scroll-spec";
import { nonEmptyStringSchema, hikooIdSchema, z } from "@hikoo-core/ai-tide-core";
import { HistorianJobRunner } from "@hikoo-core/ai-tide-core/knowledge-jobs";
import type { EchoesArchive } from "./archive.js";
import { echoKeySchema, parseEchoKey, safeNativeSessionIdSchema, type EchoHistorianConfigResponse } from "./types.js";

const tierSchema = z.enum(["global", "workspace", "repo"]);
const scopeSchema = z.strictObject({ workspaceId: hikooIdSchema.optional(), repoId: hikooIdSchema.optional() });
export const knowledgeListSchema = scopeSchema.extend({ tier: tierSchema.optional(), query: z.string().optional() });
export const knowledgeReadSchema = scopeSchema.extend({
  tier: tierSchema,
  relativePath: z.string().refine(isMarkdownPath, "Expected a relative Markdown path."),
});
export const knowledgeSaveSchema = knowledgeReadSchema.extend({
  content: z.string(),
  mode: z.enum(["create", "overwrite", "append"]),
});
const sessionLocatorSchema = scopeSchema.omit({ repoId: true }).extend({
  echoKey: echoKeySchema,
  memberId: hikooIdSchema.optional(),
  recordId: nonEmptyStringSchema.optional(),
  targetId: hikooIdSchema.optional(),
  nativeSessionId: safeNativeSessionIdSchema.optional(),
  harnessId: hikooIdSchema.optional(),
  cwd: nonEmptyStringSchema.optional(),
  title: z.string().optional(),
  createdAt: z.string().optional(),
});
type SessionLocator = z.infer<typeof sessionLocatorSchema>;
const sessionLocators = z.array(sessionLocatorSchema).min(1).max(20);
export const historianSourcesInputSchema = z.strictObject({ sources: sessionLocators });
const identityFields = { identityId: hikooIdSchema.optional(), harnessId: hikooIdSchema.optional() };
const atMostOneIdentity = ({ identityId, harnessId }: WorkspaceHistorianConfig) => !identityId || !harnessId;
const hasSources = (params: { sources?: SessionLocator[]; echoKeys?: string[] }) => Boolean(params.sources || params.echoKeys);
const distillFields = scopeSchema.extend({
  echoKeys: z.array(echoKeySchema).min(1).max(20).optional(),
  sources: sessionLocators.optional(),
  ...identityFields,
  instruction: nonEmptyStringSchema.optional(),
  targetTier: tierSchema.default("global"),
  topic: z.string().optional(),
});
export const distillSchema = distillFields.extend({ instruction: nonEmptyStringSchema })
  .refine(hasSources, "Provide sources or echoKeys.")
  .refine(({ identityId, harnessId }) => (identityId !== undefined) !== (harnessId !== undefined), "Choose one identity or harness.");
export const historianConfigSchema = z.strictObject({ workspaceId: hikooIdSchema.optional() });
export const defaultHistorianIdentitySchema = z.strictObject(identityFields).refine(atMostOneIdentity, "Choose one identity or harness.");
export const enqueueHistorianSchema = distillFields.refine(hasSources, "Provide sources or echoKeys.")
  .refine(atMostOneIdentity, "Choose one identity or harness.");
export const jobSchema = z.strictObject({ jobId: nonEmptyStringSchema });

type WorkspaceLocation = { root: string; document: NonNullable<Awaited<ReturnType<typeof readWorkspaceFile>>> };
type HistorianChange = { historianChanged: true; distillJob?: Omit<HistorianJobSnapshot, "draft"> } | { knowledgeChanged: true };
const center = "hikoo.as-ai-has-written", enqueueMethod = "historian.jobs.enqueueEchoes";
const centerUnavailable = () => failedPrecondition("知识任务中心当前不可用，请确认主应用「如AI所书」已就绪。", { code: "HISTORIAN_CENTER_UNAVAILABLE" });
const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

export class EchoesHistorian {
  private readonly runner: HistorianJobRunner;
  private readonly knowledge: KnowledgeBase;
  private disposed = false;

  constructor(
    private readonly archive: EchoesArchive,
    private readonly changed: (details: HistorianChange) => void,
    private readonly historianMode?: HistorianFeatureMode,
  ) {
    this.knowledge = new KnowledgeBase(archive.homeDir);
    this.runner = new HistorianJobRunner(archive.host, ({ draft: _draft, ...distillJob }) => {
      if (!this.disposed) this.changed({ historianChanged: true, distillJob });
    });
  }

  private requireFeatureEnabled() {
    if (!isHistorianFeatureEnabled(this.historianMode))
      throw failedPrecondition("知识库功能即将上线，当前暂未开放。", { code: HISTORIAN_COMING_SOON_CODE });
  }

  private async workspace(workspaceId: string): Promise<WorkspaceLocation> {
    const entry = await readResource(this.archive.homeDir, "workspace", workspaceId) as WorkspaceEntry;
    const root = await realpath(entry.rootPath);
    const document = await readWorkspaceFile(root);
    if (!document || document.id !== workspaceId) throw notFound("Workspace not found.");
    return { root, document };
  }

  private async targets({ tier, workspaceId, repoId }: Pick<z.infer<typeof knowledgeListSchema>, "tier" | "workspaceId" | "repoId">) {
    if (tier === "global") return [];
    if (!workspaceId) {
      if (tier) throw invalidArgument("workspaceId is required for workspace or repository knowledge.");
      return [];
    }
    const { root, document } = await this.workspace(workspaceId);
    const { config } = await readGlobalHistorianConfigWithDiagnostic(this.archive.homeDir);
    const effective = resolveEffectiveHistorianConfig(config, document.historian);
    const repos = repoId && tier !== "workspace" ? document.repos.filter(repo => repo.id === repoId) : document.repos;
    if (repoId && tier !== "workspace" && !repos.length) throw notFound("Repository not found.");
    return [{ workspaceId, workspaceRoot: root, repos, repoDocsRelPath: effective.config.repoDocsRelPath }];
  }

  async list(params: z.infer<typeof knowledgeListSchema>) {
    const search = params.query?.trim().toLowerCase();
    const entries = await this.knowledge.list(await this.targets(params), { tier: params.tier });
    return { entries: entries.filter(entry => !search || [entry.relativePath, entry.title, entry.excerpt, entry.frontmatter?.topic]
      .some(value => value?.toLowerCase().includes(search))).slice(0, 200) };
  }

  async read(params: z.infer<typeof knowledgeReadSchema>) {
    return this.knowledge.read(params, params.relativePath, await this.targets(params));
  }

  async save(params: z.infer<typeof knowledgeSaveSchema>) {
    this.requireFeatureEnabled();
    const saved = await this.knowledge.save(params, params.relativePath, params.content, params.mode, await this.targets(params));
    this.changed({ knowledgeChanged: true });
    return saved;
  }

  private centerAvailable() {
    return this.archive.host.listCapabilityProviders("groups").some(p => p.pluginId === center && p.capability.methods?.includes(enqueueMethod));
  }

  private identityName({ identityId, harnessId }: WorkspaceHistorianConfig) {
    const id = identityId ?? harnessId;
    return id ? readResource(this.archive.homeDir, identityId ? "identity" : "harness", id)
      .then(item => item.name).catch(error => { if (!absent(error)) throw error; return undefined; }) : undefined;
  }

  async configGet({ workspaceId }: z.infer<typeof historianConfigSchema>): Promise<EchoHistorianConfigResponse> {
    const { config: global, diagnostic: globalDiagnostic } = await readGlobalHistorianConfigWithDiagnostic(this.archive.homeDir);
    const location = workspaceId ? await this.workspace(workspaceId).catch(error => {
      if (!absent(error) && !(isVortexError(error) && error.code === "NOT_FOUND")) throw error;
    }) : undefined;
    const effective = location ? resolveEffectiveHistorianConfig(global, location.document.historian) : undefined;
    const selection = effective?.config ?? global, identityName = await this.identityName(selection);
    return { global, globalDiagnostic, effective, identityName, missingIdentity: !identityName,
      historianCenterAvailable: this.centerAvailable() };
  }

  async setDefaultIdentity({ identityId, harnessId }: z.infer<typeof defaultHistorianIdentitySchema>) {
    this.requireFeatureEnabled();
    if ((identityId || harnessId) && !await this.identityName({ identityId, harnessId })) throw notFound("知识提炼身份不存在，请重新选择。");
    await patchGlobalHistorianConfig(this.archive.homeDir, { identityId, harnessId });
    this.changed({ historianChanged: true });
    return this.configGet({});
  }

  private async sessionSource(locator: SessionLocator): Promise<HistorianSource> {
    const { echoKey, workspaceId, memberId } = locator;
    const exact = workspaceId || memberId
      ? workspaceId && memberId
      : locator.recordId || (locator.targetId && locator.nativeSessionId);
    const record = exact ? locator : await this.archive.resolveRecord(echoKey, locator);
    const key = parseEchoKey(echoKey);
    const recordId = record.recordId ?? (key.kind === "rec" ? key.recordId : undefined);
    const pages: string[] = [];
    let beforeId: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const { messages, truncated, oldestId } = await this.archive.history({ ...record, recordId, beforeId, preferOffline: true, limit: 100 });
      if (!messages.length || (beforeId && oldestId === beforeId)) break;
      pages.push(messages.map(message => {
        const text = message.parts.flatMap(part => part.type === "text" && part.text.trim() ? [part.text.trim()] : []).join("\n");
        return text ? message.role + "：\n" + text : "";
      }).filter(Boolean).join("\n\n"));
      if (!truncated || !oldestId) break;
      beforeId = oldestId;
    }
    return {
      id: echoKey, kind: "session", provider: record.targetId, workspaceId: record.workspaceId, createdAt: record.createdAt,
      title: record.title ?? record.nativeSessionId ?? echoKey, content: pages.reverse().filter(Boolean).join("\n\n"),
    };
  }

  async collectSources({ echoKeys, sources }: Pick<z.infer<typeof enqueueHistorianSchema>, "echoKeys" | "sources">) {
    const locators: SessionLocator[] = sources ?? (echoKeys ?? []).map(echoKey => ({ echoKey }));
    const selected = new Map(locators.map(source => [`${source.workspaceId ?? ""}|${source.memberId ?? ""}|${source.echoKey}`, source]));
    const sessions = (await Promise.all([...selected.values()].map(source => this.sessionSource(source)))).filter(source => source.content);
    if (!sessions.length) throw failedPrecondition("所选会话暂无可提炼的正文。");
    return sessions;
  }

  async enqueue({ echoKeys, sources, ...params }: z.infer<typeof enqueueHistorianSchema>) {
    this.requireFeatureEnabled();
    if (!this.centerAvailable()) throw centerUnavailable();
    const selected = await this.collectSources({ echoKeys, sources });
    try {
      return await this.archive.host.callCapability<HistorianJobStarted>("groups", enqueueMethod, { ...params, sources: selected }, { pluginId: center });
    } catch (error) {
      if (isVortexError(error) && error.code === "NOT_FOUND" &&
          (error.details?.capability === "groups" || error.details?.pluginId === center || !this.centerAvailable())) throw centerUnavailable();
      throw error;
    }
  }

  async distill({ echoKeys, sources, identityId, harnessId, instruction, targetTier, workspaceId, repoId, topic }: z.infer<typeof distillSchema>) {
    this.requireFeatureEnabled();
    if (this.disposed) throw failedPrecondition("知识提炼已停止。");
    const home = this.archive.homeDir;
    const [targets, identity] = await Promise.all([
      this.targets({ tier: targetTier, workspaceId, repoId }), this.identityName({ identityId, harnessId }),
    ]);
    if (!identity) throw notFound("知识提炼身份不存在，请重新选择。");
    this.knowledge.resolveFolder({ tier: targetTier, workspaceId, repoId }, targets);
    const cwd = targets[0]?.workspaceRoot ?? (workspaceId ? (await this.workspace(workspaceId)).root : undefined);
    const sessions = await this.collectSources({ echoKeys, sources });
    const defaultCwd = globalKnowledgeDir(home);
    if (!cwd) {
      await mkdir(defaultCwd, { mode: 0o700 }).catch(error => { if (error.code !== "EEXIST") throw error; });
      if (!(await lstat(defaultCwd)).isDirectory()) throw failedPrecondition("全局知识目录不可用。");
    }
    if (this.disposed) throw failedPrecondition("知识提炼已停止。");
    return this.runner.start({ identityId, harnessId, instruction, sources: sessions, targetTier, repoId, cwd, defaultCwd, topic });
  }

  jobGet({ jobId }: { jobId: string }) {
    const snapshot = this.runner.get(jobId);
    if (!snapshot) throw notFound("Historian job not found.");
    return snapshot;
  }

  jobCancel({ jobId }: { jobId: string }) {
    this.requireFeatureEnabled();
    const snapshot = this.runner.cancel(jobId);
    if (!snapshot) throw notFound("Historian job not found.");
    const { draft: _draft, ...status } = snapshot;
    return status;
  }

  dispose(): void {
    this.disposed = true;
    this.runner.dispose();
  }
}
