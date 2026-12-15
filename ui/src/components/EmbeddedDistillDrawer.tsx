import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  Button,
  Field,
  IdentitySelect,
  LightDialog,
  Notice,
  Select,
  useUiLocale,
  type HistorianTierOption,
  type IdentityOption,
  type SelectOptionItem,
} from "@hikoo-core/ai-weaver-ui/react";
import {
  decodeIdentityKey,
  errorText,
  type EchoHistorianConfigResponse,
  type EchoSessionItem,
} from "../echoes-types.js";
import { t } from "../i18n.js";

export interface EmbeddedDistillDrawerProps {
  open: boolean;
  targets: readonly EchoSessionItem[];
  tiers: readonly HistorianTierOption[];
  identities: readonly IdentityOption[];
  historianConfig: EchoHistorianConfigResponse | null;
  sharedWorkspaceId?: string;
  onClose: () => void;
  onOpenPolicyConfig: (workspaceId?: string) => void;
  onSubmitEnqueue: (params: {
    targetTier: "global" | "workspace" | "repo";
    workspaceId?: string;
    repoId?: string;
    identityId?: string;
    harnessId?: string;
    topic?: string;
    instruction?: string;
  }) => Promise<void>;
}

function tierKeyOf(option: HistorianTierOption): string {
  return `${option.tier}:${option.repoId ?? ""}`;
}

export function EmbeddedDistillDrawer({
  open,
  targets,
  tiers,
  identities,
  historianConfig,
  sharedWorkspaceId,
  onClose,
  onOpenPolicyConfig,
  onSubmitEnqueue,
}: EmbeddedDistillDrawerProps) {
  const locale = useUiLocale();
  const fieldPrefix = useId();
  const [selectedTierKey, setSelectedTierKey] = useState("global:");
  const [overrideIdentityKey, setOverrideIdentityKey] = useState("");
  const [topic, setTopic] = useState("");
  const [instruction, setInstruction] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveConfig = historianConfig?.effective?.config ?? historianConfig?.global;
  const effectiveMode = historianConfig?.effective?.mode ?? "inherit";

  useEffect(() => {
    if (!open) return;
    setSelectedTierKey(tiers[0] ? tierKeyOf(tiers[0]) : "global:");
    setOverrideIdentityKey("");
    setTopic("");
    setInstruction(effectiveConfig?.defaultInstruction ?? "");
    setError(null);
  }, [effectiveConfig?.defaultInstruction, open, tiers]);

  const tierSelectOptions = useMemo<SelectOptionItem[]>(
    () =>
      tiers.map((item) => ({
        value: tierKeyOf(item),
        label: item.label,
        description: item.pathPrefix,
      })),
    [tiers, locale],
  );

  const chosenTier = tiers.find((item) => tierKeyOf(item) === selectedTierKey) ?? tiers[0];
  const centerUnavailable = historianConfig !== null && !historianConfig.historianCenterAvailable;
  const hasConfiguredIdentity = Boolean(effectiveConfig?.identityId || effectiveConfig?.harnessId);
  const missingIdentity = !overrideIdentityKey && (!hasConfiguredIdentity || (historianConfig?.missingIdentity ?? true));

  const policySummary = historianConfig
    ? `${
        effectiveMode === "override"
          ? t("echoes.enqueue.policyOverride", "生效策略：工作区覆写")
          : t("echoes.enqueue.policyGlobal", "生效策略：全局默认")
      }${historianConfig.identityName ? `（${historianConfig.identityName}）` : ""}`
    : t("echoes.enqueue.policyGlobal", "生效策略：全局默认");

  const handleSubmit = useCallback(async () => {
    if (submitting || centerUnavailable || missingIdentity || !chosenTier) return;
    setSubmitting(true);
    setError(null);
    try {
      const ref = overrideIdentityKey ? decodeIdentityKey(overrideIdentityKey) : null;
      await onSubmitEnqueue({
        targetTier: chosenTier.tier,
        ...(sharedWorkspaceId ? { workspaceId: sharedWorkspaceId } : {}),
        ...(chosenTier.tier === "repo" && chosenTier.repoId ? { repoId: chosenTier.repoId } : {}),
        ...(ref && "identity" in ref ? { identityId: ref.identity } : {}),
        ...(ref && "harness" in ref ? { harnessId: ref.harness } : {}),
        ...(topic.trim() ? { topic: topic.trim() } : {}),
        ...(instruction.trim() ? { instruction: instruction.trim() } : {}),
      });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  }, [
    centerUnavailable,
    chosenTier,
    instruction,
    missingIdentity,
    onSubmitEnqueue,
    overrideIdentityKey,
    sharedWorkspaceId,
    submitting,
    topic,
  ]);

  const hasDraft = Boolean(
    topic.trim() ||
      overrideIdentityKey ||
      (instruction.trim() && instruction !== (effectiveConfig?.defaultInstruction ?? "")),
  );

  return (
    <LightDialog
      open={open}
      onClose={onClose}
      closeOnBackdrop={!hasDraft}
      busy={submitting}
      size="lg"
      title={t("echoes.enqueue.title", "入队忆庭知识提炼")}
      eyebrow={t("echoes.enqueue.eyebrow", "轻量触发 · 统一在「知识库 → 提炼任务」审阅入库")}
      footer={
        <>
          <Button size="small" variant="quiet" disabled={submitting} onClick={onClose}>
            {t("echoes.enqueue.cancel", "取消")}
          </Button>
          <Button
            size="small"
            variant="primary"
            busy={submitting}
            disabled={centerUnavailable || missingIdentity || targets.length === 0}
            onClick={() => void handleSubmit()}
          >
            {t("echoes.enqueue.submit", "入队提炼任务")}
          </Button>
        </>
      }
    >
      <div className="echoes-drawer-form">
        <div className="sp-historian-source-bar">
          <span>
            {t("echoes.enqueue.selectedCount", "已选 {count} 条离线会话作为提炼素材", {
              count: targets.length,
            })}
          </span>
        </div>

        <div className="echoes-enqueue-policy">
          <span>{policySummary}</span>
          <Button
            size="small"
            variant="quiet"
            onClick={() => {
              onClose();
              onOpenPolicyConfig(sharedWorkspaceId);
            }}
          >
            {t("echoes.enqueue.adjustPolicy", "调整忆庭策略 →")}
          </Button>
        </div>

        {centerUnavailable && (
          <Notice
            tone="warn"
            text={t("echoes.enqueue.centerUnavailable", "忆庭任务中心当前不可用，请确认主应用「如AI所书」已就绪。")}
          />
        )}

        {!centerUnavailable && missingIdentity && (
          <div className="echoes-missing-banner" role="status">
            <span className="echoes-missing-banner-text">
              {t("echoes.enqueue.missingId", "尚未配置忆庭默认身份。可先在下方临时指定身份，或前往「忆庭配置」设置全局默认身份。")}
            </span>
            <Button
              size="small"
              variant="primary"
              onClick={() => {
                onClose();
                onOpenPolicyConfig(sharedWorkspaceId);
              }}
            >
              {t("echoes.enqueue.adjustPolicy", "调整忆庭策略 →")}
            </Button>
          </div>
        )}

        {error && <Notice tone="error" text={error} />}

        <Field label={t("echoes.enqueue.targetTier", "预期落盘层级")}>
          <Select
            ariaLabel={t("echoes.enqueue.targetTier", "预期落盘层级")}
            options={tierSelectOptions}
            value={selectedTierKey}
            onChange={setSelectedTierKey}
          />
        </Field>

        <Field label={t("echoes.enqueue.identityOverride", "执行身份（留空则沿用生效策略）")}>
          <IdentitySelect
            label={t("echoes.enqueue.identityOverride", "执行身份（留空则沿用生效策略）")}
            options={identities}
            value={overrideIdentityKey}
            onChange={setOverrideIdentityKey}
            allowEmpty
            emptyLabel={t("echoes.enqueue.policyGlobal", "生效策略：全局默认")}
            placeholder={
              historianConfig?.identityName ||
              t("echoes.historian.standaloneIdPh", "选择默认忆庭身份或本机原生引擎…")
            }
          />
        </Field>

        <Field label={t("echoes.enqueue.topic", "主题标签（可选）")} htmlFor={`${fieldPrefix}-topic`}>
          <input
            id={`${fieldPrefix}-topic`}
            className="sp-input"
            maxLength={160}
            value={topic}
            placeholder={t("echoes.enqueue.topicPh", "例如：排障复盘、接口约定")}
            onChange={(e) => setTopic(e.target.value)}
          />
        </Field>

        <Field label={t("echoes.enqueue.instruction", "提炼要求")} htmlFor={`${fieldPrefix}-inst`}>
          <textarea
            id={`${fieldPrefix}-inst`}
            className="sp-textarea echoes-textarea"
            rows={4}
            value={instruction}
            placeholder={t("echoes.enqueue.instructionPh", "例如：提炼关键结论、踩坑点与后续行动项，保留来源会话引用。")}
            onChange={(e) => setInstruction(e.target.value)}
          />
        </Field>

      </div>
    </LightDialog>
  );
}
