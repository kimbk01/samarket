"use client";

import { useCallback, useEffect, useMemo, useState, Suspense } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { catalogPair } from "@/lib/i18n/catalog-pair";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminOpsCrossLinkBar } from "@/components/admin/AdminOpsCrossLinkBar";
import { AdminCard } from "@/components/admin/AdminCard";
import { BoardPointPolicyForm } from "@/components/admin/point-policies/BoardPointPolicyForm";
import { adminFetch } from "@/lib/admin/admin-fetch-client";
import { useAdminPointPolicyData } from "@/hooks/useAdminPointPolicyData";
import {
  COMMUNITY_GLOBAL_BOARD_KEY,
  COMMUNITY_QNA_BOARD_KEY,
  communityPolicyAdminMode,
} from "@/lib/community-points/policy-resolver";
import type { BoardPointPolicy } from "@/lib/types/point-policy";
import { buildBoardPointPolicySavePayload } from "@/lib/admin/community-admin/board-point-policy-save-payload";
import { ARO_IA_001_FINANCE_POINT_POLICIES_PATH } from "@/lib/admin/aro-ia-001-community-common-links";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import {
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
  AdminTechDetails,
} from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { useAdminMe } from "@/hooks/useAdminMe";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type TabId = "global" | "boards";

type TopicRow = { id: string; slug: string; name: string; is_feed_sort?: boolean };

/** `tone: "warning"` = 409(다른 관리자 선처리) 노란 배너 (정보 공유 설계 §4-5 E9) */
type SaveResult = { ok: true; message: string; tone?: "warning" } | { ok: false; code: string } | null;

function formatRewardLine(
  p: BoardPointPolicy,
  which: "write" | "comment",
  labels: { none: string; random: string; fixed: string }
) {
  const type = which === "write" ? p.writeRewardType : p.commentRewardType;
  if (!p.isActive) return labels.none;
  if (type === "random") return labels.random;
  return labels.fixed;
}

export function AdminCommunityPointPoliciesPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  // 권한 로딩 중·권한 없음 = 저장 비활성 (정보 공유 설계 §4-5 E3 · 접근 표 `/admin/community/point-policies` = perm("point"))
  const { isSuperAdmin, permissions, loading: meLoading } = useAdminMe();
  const canPoint = !meLoading && communityAreaAllowed(permissions, "points", isSuperAdmin);
  const noPermTitle = canPoint ? undefined : t("admin_info_share_c_no_perm_point");
  const [tab, setTab] = useState<TabId>("global");
  const [refresh, setRefresh] = useState(0);
  const { policies, loading: policiesLoading, loaded: policiesLoaded, error: policiesError } = useAdminPointPolicyData(refresh);
  const [topics, setTopics] = useState<TopicRow[]>([]);
  const [topicsError, setTopicsError] = useState<{ code: string; status: number } | null>(null);
  /** 전역 탭 — 한 번에 정책 1개만 편집 (화면 primary [저장] 1개) */
  const [globalWhich, setGlobalWhich] = useState<"global" | "qna">("global");
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<SaveResult>(null);

  const byKey = useMemo(() => {
    const m = new Map<string, BoardPointPolicy>();
    for (const p of policies) m.set(String(p.boardKey).toLowerCase(), p);
    return m;
  }, [policies]);

  const globalPolicy = byKey.get(COMMUNITY_GLOBAL_BOARD_KEY) ?? null;
  const qnaPolicy = byKey.get(COMMUNITY_QNA_BOARD_KEY) ?? null;

  const contentTopics = useMemo(
    () => topics.filter((tp) => !tp.is_feed_sort),
    [topics]
  );

  const refreshAll = useCallback(() => setRefresh((r) => r + 1), []);

  useEffect(() => {
    void (async () => {
      try {
        // 주제 목록 = 포인트(point) 권한 API — 게시판 관리(content) 권한 없는 포인트 담당도 정책을 볼 수 있게 (R9)
        const res = await adminFetch("/api/admin/point-policies/board?include=topics", { credentials: "include" });
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; topics?: TopicRow[] };
        if (!res.ok || json.ok === false || !Array.isArray(json.topics)) {
          // 실패해도 직전 목록은 지우지 않는다 (§8-5) — 「게시판 없음」으로 보이지 않게 오류 상태로
          setTopicsError({ code: json.error || "load_failed", status: res.status });
          return;
        }
        setTopics(json.topics);
        setTopicsError(null);
      } catch {
        setTopicsError({ code: "network_error", status: 0 });
      }
    })();
  }, [refresh]);

  /**
   * 정책 저장 (C-19 · CTA 표준 §C-0-2 「포인트 정책 저장 = L3」 · 정보 공유 설계 §5-4 E8) — 확인(사유 + 정책 이름 재입력)
   * → 저장(사유·화면이 읽은 정책 버전 전송·감사) → 응답 확인 → 결과 배너.
   * 실패하면 입력 화면을 그대로 두고 실패 배너를 보인다. 409(다른 관리자 선처리)면 노란 배너 + 최신 정책 다시 불러오기.
   * 처리 중에는 다시 저장할 수 없다.
   */
  const savePolicy = async (
    values: Partial<BoardPointPolicy>,
    fallback: BoardPointPolicy | null,
    label: string
  ): Promise<boolean> => {
    if (saving) return false;
    const c = await confirmAdminAction({
      level: adminActionLevel("communityPointPolicySave"),
      ko,
      title: t("admin_community_point_policy_save_title"),
      description: t("admin_community_point_policy_save_desc", { label }),
      confirmLabel: t("admin_community_point_policy_save_title"),
      retypeValue: label,
    });
    if (!c.ok) return false;
    /** 다른 게시판의 틀(전체 공통 정책)이면 값만 빌리고 id·버전은 비운다 — 공통 정책 덮어쓰기 방지 */
    const { policy: full, expectedUpdatedAt } = buildBoardPointPolicySavePayload(values, fallback);
    setSaving(true);
    setResult(null);
    try {
      const res = await adminFetch("/api/admin/point-policies/board", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...full, reason: c.reason, expectedUpdatedAt }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        audit_warning?: string;
      };
      if (res.status === 409 && json.error === "stale") {
        setResult({ ok: true, tone: "warning", message: t("admin_info_share_c_stale_reloaded") });
        setSelectedTopic(null);
        refreshAll();
        return false;
      }
      if (!res.ok || json.ok !== true) {
        setResult({ ok: false, code: json.error || (res.status === 403 ? "forbidden" : "save_failed") });
        return false;
      }
      const saved = t("admin_community_point_policy_saved", { label });
      setResult({
        ok: true,
        message:
          json.audit_warning === "audit_failed"
            ? `${saved} ${t("admin_community_point_policy_audit_failed")}`
            : saved,
      });
      refreshAll();
      return true;
    } catch {
      setResult({ ok: false, code: "network_error" });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const tabs: { id: TabId; label: string }[] = [
    { id: "global", label: t("admin_community_point_tab_global") },
    { id: "boards", label: t("admin_community_point_tab_boards") },
  ];

  return (
    <div className="space-y-4 text-sam-fg" data-aro-ops-ux-001-w3="1" data-admin-mgmt-proof="community-point-policies">
      <AdminPageHeader
        titleKey="admin_community_point_page_title"
        description={t("admin_community_point_page_desc")}
      />
      <Suspense fallback={null}>
        <AdminOpsCrossLinkBar
          links={[
            {
              href: ARO_IA_001_FINANCE_POINT_POLICIES_PATH,
              labelKo: catalogPair("admin_s7m_point_to_finance").ko,
              labelEn: catalogPair("admin_s7m_point_to_finance").en,
              dataAttr: "community-point-to-finance",
            },
          ]}
          noteKo={t("admin_community_point_policies_note")}
          noteEn="Community post/comment reward policies. Points are shared across the service."
        />
      </Suspense>
      <span className="sr-only" data-admin-writer="board_point_policies" />

      {saving ? (
        <p role="status" className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body text-sam-muted">
          {t("admin_community_point_policy_saving")}
        </p>
      ) : null}
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      <p className="flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body text-sam-muted">
        {t("admin_community_point_policy_history_note")}
        <AdminActionLink href="/admin/community/points?type=community_reward" variant="ghost">
          {t("admin_community_point_policy_open_history")}
        </AdminActionLink>
      </p>

      <div className="flex flex-wrap gap-2">
        {tabs.map((item) => (
          <AdminChipButton key={item.id} selected={tab === item.id} onClick={() => setTab(item.id)}>
            {item.label}
          </AdminChipButton>
        ))}
      </div>

      {policiesError ? (
        <AdminErrorState ko={ko} code={policiesError.code} httpStatus={policiesError.httpStatus} onRetry={refreshAll} />
      ) : null}
      {policiesLoading && !policiesLoaded && policies.length === 0 ? <AdminLoadingState ko={ko} /> : null}

      {tab === "global" && (policiesLoaded || policies.length > 0) ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("admin_community_point_policy_edit_group")}>
            <AdminChipButton selected={globalWhich === "global"} onClick={() => setGlobalWhich("global")}>
              {t("admin_community_point_global_title")}
            </AdminChipButton>
            <AdminChipButton selected={globalWhich === "qna"} onClick={() => setGlobalWhich("qna")}>
              {t("admin_community_point_qna_title")}
            </AdminChipButton>
          </div>
          {globalWhich === "global" ? (
          <AdminCard title={t("admin_community_point_global_title")}>
            {globalPolicy ? (
              <BoardPointPolicyForm
                key={`global:${globalPolicy.id ?? ""}:${globalPolicy.updatedAt ?? ""}`}
                initial={globalPolicy}
                disabled={saving || !canPoint}
                submitTitle={noPermTitle}
                submitLabel={t("admin_community_point_policy_save_title")}
                onSubmit={(values) =>
                  void savePolicy(
                    {
                      ...values,
                      boardKey: COMMUNITY_GLOBAL_BOARD_KEY,
                      policyLayer: "global",
                      inheritGlobal: false,
                    },
                    globalPolicy,
                    t("admin_community_point_global_title")
                  )
                }
              />
            ) : (
              <p className="sam-text-body-secondary text-sam-muted">{t("admin_community_point_empty")}</p>
            )}
          </AdminCard>
          ) : (
          <AdminCard title={t("admin_community_point_qna_title")}>
            {qnaPolicy ? (
              <BoardPointPolicyForm
                key={`qna:${qnaPolicy.id ?? ""}:${qnaPolicy.updatedAt ?? ""}`}
                initial={qnaPolicy}
                disabled={saving || !canPoint}
                submitTitle={noPermTitle}
                submitLabel={t("admin_community_point_policy_save_title")}
                onSubmit={(values) =>
                  void savePolicy(
                    {
                      ...values,
                      boardKey: COMMUNITY_QNA_BOARD_KEY,
                      policyLayer: "qna",
                      inheritGlobal: false,
                    },
                    qnaPolicy,
                    t("admin_community_point_qna_title")
                  )
                }
              />
            ) : (
              <p className="sam-text-body-secondary text-sam-muted">{t("admin_community_point_empty")}</p>
            )}
          </AdminCard>
          )}
        </div>
      ) : null}

      {tab === "boards" && (policiesLoaded || policies.length > 0) ? (
        <AdminCard title={t("admin_community_point_tab_boards")}>
          {topicsError ? (
            <AdminErrorState ko={ko} code={topicsError.code} httpStatus={topicsError.status} onRetry={refreshAll} />
          ) : null}
          <AdminManagementTableViewport frame="none">
            <table className="w-full min-w-[720px] text-left sam-text-body-secondary">
              <thead>
                <tr className="border-b border-sam-border text-sam-meta">
                  <th className="py-2 pr-2">{t("admin_community_point_col_board")}</th>
                  <th className="py-2 pr-2">{t("admin_community_point_col_mode")}</th>
                  <th className="py-2 pr-2">{t("admin_community_point_col_post_reward")}</th>
                  <th className="py-2 pr-2">{t("admin_community_point_col_comment_reward")}</th>
                  <th className="py-2">{t("admin_posts_col_manage")}</th>
                </tr>
              </thead>
              <tbody>
                {contentTopics.map((tp) => {
                  const row = byKey.get(tp.slug.toLowerCase()) ?? null;
                  const mode = communityPolicyAdminMode(row);
                  const shown =
                    mode === "override" && row
                      ? row
                      : tp.slug.toLowerCase() === "question" || tp.slug.toLowerCase() === "qna"
                        ? qnaPolicy ?? globalPolicy
                        : globalPolicy;
                  return (
                    <tr key={tp.id} className="border-b border-sam-border-soft">
                      <td className="py-2 pr-2 font-medium">{tp.name}</td>
                      <td className="py-2 pr-2">
                        {mode === "override"
                          ? t("admin_community_point_override")
                          : t("admin_community_point_inherit")}
                      </td>
                      <td className="py-2 pr-2">
                        {shown
                          ? formatRewardLine(shown, "write", {
                              none: t("admin_community_point_none"),
                              random: t("admin_community_point_reward_random", {
                                min: shown.writeRandomMin,
                                max: shown.writeRandomMax,
                              }),
                              fixed: t("admin_community_point_reward_fixed", {
                                n: shown.writeFixedPoint,
                              }),
                            })
                          : "—"}
                      </td>
                      <td className="py-2 pr-2">
                        {shown
                          ? formatRewardLine(shown, "comment", {
                              none: t("admin_community_point_none"),
                              random: t("admin_community_point_reward_random", {
                                min: shown.commentRandomMin,
                                max: shown.commentRandomMax,
                              }),
                              fixed: t("admin_community_point_reward_fixed", {
                                n: shown.commentFixedPoint,
                              }),
                            })
                          : "—"}
                      </td>
                      <td className="py-2">
                        <AdminActionButton variant="ghost" size="sm" onClick={() => setSelectedTopic(tp.slug)}>
                          {t("admin_topics_btn_edit")}
                        </AdminActionButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </AdminManagementTableViewport>
          {selectedTopic ? (
            <TopicOverrideEditor
              slug={selectedTopic}
              name={contentTopics.find((x) => x.slug === selectedTopic)?.name ?? selectedTopic}
              existing={byKey.get(selectedTopic.toLowerCase()) ?? null}
              globalPolicy={globalPolicy}
              saving={saving}
              canWrite={canPoint}
              noPermTitle={noPermTitle}
              onClose={() => setSelectedTopic(null)}
              onSave={async (values, inherit) => {
                const topicName = contentTopics.find((x) => x.slug === selectedTopic)?.name ?? selectedTopic;
                const ok = await savePolicy(
                  {
                    ...values,
                    boardKey: selectedTopic.toLowerCase(),
                    boardName:
                      contentTopics.find((x) => x.slug === selectedTopic)?.name ?? selectedTopic,
                    policyLayer: "topic",
                    inheritGlobal: inherit,
                    id: byKey.get(selectedTopic.toLowerCase())?.id,
                  },
                  byKey.get(selectedTopic.toLowerCase()) ?? globalPolicy,
                  topicName
                );
                if (ok) setSelectedTopic(null);
              }}
            />
          ) : null}
        </AdminCard>
      ) : null}

    </div>
  );
}

function TopicOverrideEditor(props: {
  slug: string;
  name: string;
  existing: BoardPointPolicy | null;
  globalPolicy: BoardPointPolicy | null;
  /** 저장 처리 중 — 버튼 비활성 */
  saving?: boolean;
  /** 포인트 권한 (로딩 중·없음 = 저장 비활성 · 정보 공유 설계 §4-5 E3) */
  canWrite: boolean;
  noPermTitle?: string;
  onClose: () => void;
  onSave: (values: Partial<BoardPointPolicy>, inherit: boolean) => Promise<void>;
}) {
  const { t } = useI18n();
  const [inherit, setInherit] = useState(communityPolicyAdminMode(props.existing) !== "override");
  const initial = props.existing ?? props.globalPolicy;

  return (
    <div className="mt-4 space-y-3 rounded-ui-rect border border-sam-border p-3">
      <p className="font-medium">{props.name}</p>
      <AdminTechDetails ko>board_key: {props.slug}</AdminTechDetails>
      <div className="flex gap-3">
        <label className="flex items-center gap-2">
          <input type="radio" checked={inherit} onChange={() => setInherit(true)} />
          {t("admin_community_point_inherit")}
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" checked={!inherit} onChange={() => setInherit(false)} />
          {t("admin_community_point_override")}
        </label>
      </div>
      {!inherit && initial ? (
        <BoardPointPolicyForm
          key={`${props.slug}:${initial.id ?? ""}:${initial.updatedAt ?? ""}`}
          initial={{ ...initial, boardKey: props.slug, boardName: props.name }}
          onCancel={props.onClose}
          disabled={props.saving || !props.canWrite}
          submitTitle={props.noPermTitle}
          submitLabel={t("admin_community_point_policy_save_title")}
          onSubmit={(values) => void props.onSave(values, false)}
        />
      ) : (
        <div className="flex gap-2">
          <AdminActionButton variant="secondary" size="sm" disabled={props.saving || !props.canWrite} title={props.noPermTitle} onClick={() => void props.onSave({ boardKey: props.slug }, true)}>
            {t("admin_community_point_save_inherit")}
          </AdminActionButton>
          <AdminActionButton variant="quiet" size="sm" onClick={props.onClose}>
            {t("admin_back_to_list")}
          </AdminActionButton>
        </div>
      )}
    </div>
  );
}
