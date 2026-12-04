"use client";

/**
 * `/admin/menus/trade` — legacy-style drill:
 * 주제 리스트 → 주제 상세(카테고리 + 등록 옵션) → 카테고리 상세
 * SSOT KEEP: categories / field_composition / CUT A ROOT options.
 */
import { TradeTopicBadge } from "@/components/trade/TradeTopicBadge";
import { TRADE_TOPIC_BADGE_PICKER_START_HEX } from "@/lib/categories/to-category-with-settings";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { ADMIN_WRITE_GUARD_PATHS } from "@/lib/admin/access/admin-write-guard-paths";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useCategoryAdmin } from "@/components/admin/categories/useCategoryAdmin";
import { AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { CategoryIcon } from "@/components/home/CategoryIcon";
import { CategoryFieldCompositionEditor } from "@/components/admin/categories/CategoryFieldCompositionEditor";
import { TradeMenuWritePreviewSheet } from "@/components/admin/menus/TradeMenuWritePreviewSheet";
import { updateCategory } from "@/lib/categories/updateCategory";
import { updateCategoryAdmin, updateCategorySettingsAdmin } from "@/lib/categories/admin/updateCategory";
import { createCategory } from "@/lib/categories/admin/createCategory";
import { swapCategorySortOrders } from "@/lib/categories/swapCategorySortOrder";
import { checkSlugAvailable } from "@/lib/categories/admin/checkSlugAvailable";
import { allocateUniqueCategorySlug } from "@/lib/categories/slugify-category-name";
import { notifyMainBottomNavConfigChanged } from "@/lib/app/fetch-main-bottom-nav-deduped";
import { TRADE_SUBTYPE_OPTIONS, TRADE_SUBTYPE_PRESET_VALUES } from "@/lib/types/category";
import type { CategoryWithSettings } from "@/lib/categories/types";
import type { TradeFieldCompositionPayload } from "@/lib/trade/category-form";
import { ConsoleButton } from "@/components/admin/trade-console/trade-console-ui";
import { Sam } from "@/lib/ui/sam-component-classes";
import { translateBy } from "@/lib/i18n/translate-by";

type View =
  | { kind: "list" }
  | { kind: "root"; id: string }
  | { kind: "root-create" }
  | { kind: "child"; rootId: string; childId: string }
  | { kind: "child-create"; rootId: string }
  | { kind: "options"; rootId: string };

/** 하단 탭 정리 — 실패를 묻지 않고 화면에 알린다 (재감사 2026-12-02). 반환 = 실패 코드 또는 null */
async function requestPruneOrphanMarketBottomNav(): Promise<string | null> {
  try {
    const res = await fetch("/api/admin/main-bottom-nav/prune-orphan-market", {
      method: "POST",
      cache: "no-store",
    });
    if (res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    return res.status === 403 ? "forbidden" : json.error || `http_${res.status}`;
  } catch {
    return "network_error";
  }
}

function childrenOf(all: CategoryWithSettings[], parentId: string): CategoryWithSettings[] {
  return all
    .filter((c) => c.parent_id === parentId)
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
}

function settingsFrom(cat: CategoryWithSettings) {
  const s = cat.settings;
  return {
    can_write: s?.can_write ?? true,
    has_price: s?.has_price ?? true,
    has_chat: s?.has_chat ?? true,
    has_location: s?.has_location ?? true,
    has_direct_deal: s?.has_direct_deal ?? true,
    has_free_share: s?.has_free_share ?? true,
    post_type: s?.post_type ?? "normal",
  };
}

export function AdminMenusPage() {
  const { t, safeT, language } = useI18n();
  const {
    list,
    loading,
    loadError,
    supabaseAvailable,
    load,
    handleDelete,
    showSuccess,
  } = useCategoryAdmin();

  const roots = useMemo(
    () => list.filter((c) => c.type === "trade" && c.parent_id == null),
    [list]
  );

  const [view, setView] = useState<View>({ kind: "list" });
  const [previewOpen, setPreviewOpen] = useState(false);
  const [draftComposition, setDraftComposition] = useState<unknown | null>(null);
  const [optionsDirty, setOptionsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [bottomNavSyncError, setBottomNavSyncError] = useState<string | null>(null);

  /**
   * 하단 탭 정리는 목록을 다시 읽을 때 자동으로 부른다(버튼 없음). 서버(`prune-orphan-market`)는 settings 키 또는
   * 이 화면의 쓰기 판정으로 허용하므로, 같은 판정이 없으면 요청하지 않는다 (재감사 v2 §4-5 — 403 요청·실패 안내를 만들지 않음).
   */
  const pruneWriteGuard = useAdminWriteGuard(ADMIN_WRITE_GUARD_PATHS.tradeMenuWrite);
  const canPruneBottomNav = pruneWriteGuard.allowed;
  const syncBottomNav = useCallback(async () => {
    if (!canPruneBottomNav) return;
    const failCode = await requestPruneOrphanMarketBottomNav();
    setBottomNavSyncError(failCode);
    notifyMainBottomNavConfigChanged();
  }, [canPruneBottomNav]);

  const refresh = useCallback(async () => {
    await load();
    void syncBottomNav();
  }, [load, syncBottomNav]);

  const rootById = useCallback(
    (id: string) => roots.find((r) => r.id === id) ?? list.find((c) => c.id === id) ?? null,
    [roots, list]
  );

  const activeRoot =
    view.kind === "root" || view.kind === "options" || view.kind === "child" || view.kind === "child-create"
      ? rootById(view.kind === "root" ? view.id : view.rootId)
      : null;

  const leaveOptionsIfDirty = useCallback(async () => {
    if (!optionsDirty) return true;
    const ko = language !== "en";
    const r = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: safeT("admin_menu_trade_unsaved_confirm"),
      confirmLabel: safeT("admin_menu_trade_unsaved_leave_cta"),
      destructive: true,
    });
    return r.ok;
  }, [language, optionsDirty, safeT]);

  const goList = useCallback(async () => {
    if (view.kind === "options" && !(await leaveOptionsIfDirty())) return;
    setOptionsDirty(false);
    setView({ kind: "list" });
  }, [view.kind, leaveOptionsIfDirty]);

  const openRoot = useCallback(
    async (id: string) => {
      if (view.kind === "options" && !(await leaveOptionsIfDirty())) return;
      setOptionsDirty(false);
      setView({ kind: "root", id });
    },
    [view.kind, leaveOptionsIfDirty]
  );

  const openOptions = useCallback(
    (root: CategoryWithSettings) => {
      setDraftComposition(root.settings?.field_composition ?? null);
      setOptionsDirty(false);
      setView({ kind: "options", rootId: root.id });
    },
    []
  );

  const previewCategory = useMemo((): CategoryWithSettings | null => {
    if (!activeRoot || view.kind !== "options") return null;
    const baseSettings = activeRoot.settings;
    return {
      ...activeRoot,
      settings: {
        can_write: baseSettings?.can_write ?? true,
        has_price: baseSettings?.has_price ?? true,
        has_chat: baseSettings?.has_chat ?? true,
        has_location: baseSettings?.has_location ?? true,
        has_direct_deal: baseSettings?.has_direct_deal ?? true,
        has_free_share: baseSettings?.has_free_share ?? true,
        post_type: baseSettings?.post_type ?? "normal",
        field_composition: draftComposition,
      },
    };
  }, [activeRoot, draftComposition, view.kind]);

  const saveOptions = useCallback(async () => {
    if (!activeRoot) return;
    setSaving(true);
    setFormError(null);
    try {
      /** 등록 옵션은 설정만 저장 — 주제 기본 정보(이름·배지 색 등)를 목록 값으로 다시 쓰지 않는다 */
      const res = await updateCategorySettingsAdmin(activeRoot.id, {
        ...settingsFrom(activeRoot),
        field_composition: draftComposition as TradeFieldCompositionPayload | null,
      });
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      setOptionsDirty(false);
      showSuccess(t("admin_cat_msg_saved"));
      await refresh();
    } finally {
      setSaving(false);
    }
  }, [activeRoot, draftComposition, refresh, showSuccess, t]);

  /* ── ROOT create / edit local form state ── */
  const [rootName, setRootName] = useState("");
  /** 언어 SSOT S7 — 영어 이름(고객 영어 화면) 필수 */
  const [rootNameEn, setRootNameEn] = useState("");
  const [rootActive, setRootActive] = useState(true);
  const [rootChip, setRootChip] = useState(true);
  const [rootLauncher, setRootLauncher] = useState(true);
  const [rootSubtype, setRootSubtype] = useState("general");
  const [rootSort, setRootSort] = useState(0);
  /** P-6: 주제 배지 색(#RRGGBB, 빈 값 = 기본 중립색) */
  const [rootBadgeColor, setRootBadgeColor] = useState("");

  const beginRootCreate = () => {
    setRootName("");
    setRootNameEn("");
    setRootActive(true);
    setRootChip(true);
    setRootLauncher(true);
    setRootSubtype("general");
    setRootSort(roots.length);
    setRootBadgeColor("");
    setFormError(null);
    setView({ kind: "root-create" });
  };

  const beginRootEditBasics = (root: CategoryWithSettings) => {
    setRootName(root.name);
    setRootNameEn(root.name_en ?? "");
    setRootActive(root.is_active);
    setRootChip(root.show_in_home_chips !== false);
    setRootLauncher(root.quick_create_enabled);
    setRootSubtype(
      TRADE_SUBTYPE_PRESET_VALUES.includes(root.icon_key) ? root.icon_key : "general"
    );
    setRootSort(root.sort_order);
    setRootBadgeColor(root.badge_color ?? "");
    setFormError(null);
  };

  const saveRootCreate = async () => {
    if (!rootName.trim()) return;
    setSaving(true);
    setFormError(null);
    try {
      const slug = await allocateUniqueCategorySlug(rootName, async (s) => {
        const r = await checkSlugAvailable(s);
        return r.available;
      });
      const res = await createCategory(
        {
          name: rootName.trim(),
          name_en: rootNameEn.trim() || null,
          slug,
          icon_key: rootSubtype,
          badge_color: rootBadgeColor.trim() || null,
          type: "trade",
          sort_order: rootSort,
          is_active: rootActive,
          description: null,
          quick_create_enabled: rootLauncher,
          quick_create_group: null,
          quick_create_order: 0,
          show_in_home_chips: rootChip,
          parent_id: null,
        },
        {
          can_write: true,
          has_price: true,
          has_chat: true,
          has_location: true,
          has_direct_deal: true,
          has_free_share: true,
          post_type: "normal",
        }
      );
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      showSuccess(t("admin_cat_msg_created"));
      await refresh();
      setView({ kind: "list" });
    } finally {
      setSaving(false);
    }
  };

  const saveRootBasics = async (root: CategoryWithSettings) => {
    if (!rootName.trim()) return;
    setSaving(true);
    setFormError(null);
    try {
      const res = await updateCategoryAdmin(
        root.id,
        {
          name: rootName.trim(),
          name_en: rootNameEn.trim() || null,
          slug: root.slug,
          icon_key: rootSubtype,
          badge_color: rootBadgeColor.trim() || null,
          type: "trade",
          sort_order: rootSort,
          is_active: rootActive,
          description: root.description,
          quick_create_enabled: rootLauncher,
          quick_create_group: root.quick_create_group,
          quick_create_order: root.quick_create_order,
          show_in_home_chips: rootChip,
          parent_id: null,
        },
        settingsFrom(root)
      );
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      showSuccess(t("admin_cat_msg_saved"));
      await refresh();
    } finally {
      setSaving(false);
    }
  };

  /* ── CHILD form ── */
  const [childName, setChildName] = useState("");
  const [childNameEn, setChildNameEn] = useState("");
  const [childActive, setChildActive] = useState(true);
  const [childSort, setChildSort] = useState(0);

  const beginChildCreate = (root: CategoryWithSettings) => {
    const kids = childrenOf(list, root.id);
    setChildName("");
    setChildNameEn("");
    setChildActive(true);
    setChildSort(kids.length);
    setFormError(null);
    setView({ kind: "child-create", rootId: root.id });
  };

  const beginChildEdit = (rootId: string, child: CategoryWithSettings) => {
    setChildName(child.name);
    setChildNameEn(child.name_en ?? "");
    setChildActive(child.is_active);
    setChildSort(child.sort_order);
    setFormError(null);
    setView({ kind: "child", rootId, childId: child.id });
  };

  const saveChild = async (root: CategoryWithSettings, child?: CategoryWithSettings) => {
    if (!childName.trim()) return;
    setSaving(true);
    setFormError(null);
    try {
      if (child) {
        const res = await updateCategoryAdmin(
          child.id,
          {
            name: childName.trim(),
            name_en: childNameEn.trim() || null,
            slug: child.slug,
            icon_key: child.icon_key,
            type: child.type,
            sort_order: childSort,
            is_active: childActive,
            description: child.description,
            quick_create_enabled: false,
            quick_create_group: null,
            quick_create_order: 0,
            show_in_home_chips: false,
            parent_id: root.id,
          },
          settingsFrom(child)
        );
        if (!res.ok) {
          setFormError(res.error);
          return;
        }
      } else {
        const slug = await allocateUniqueCategorySlug(childName, async (s) => {
          const r = await checkSlugAvailable(s);
          return r.available;
        });
        const res = await createCategory(
          {
            name: childName.trim(),
            name_en: childNameEn.trim() || null,
            slug,
            icon_key: root.icon_key,
            type: "trade",
            sort_order: childSort,
            is_active: childActive,
            description: null,
            quick_create_enabled: false,
            quick_create_group: null,
            quick_create_order: 0,
            show_in_home_chips: false,
            parent_id: root.id,
          },
          settingsFrom(root)
        );
        if (!res.ok) {
          setFormError(res.error);
          return;
        }
      }
      showSuccess(t("admin_cat_msg_saved"));
      await refresh();
      setView({ kind: "root", id: root.id });
    } finally {
      setSaving(false);
    }
  };

  const moveRoot = async (id: string, dir: -1 | 1) => {
    const idx = roots.findIndex((r) => r.id === id);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= roots.length) return;
    const res = await swapCategorySortOrders(roots[idx], roots[j]);
    if (res.ok) {
      showSuccess(t("admin_cat_msg_reordered"));
      await refresh();
    }
  };

  const moveChild = async (rootId: string, id: string, dir: -1 | 1) => {
    const kids = childrenOf(list, rootId);
    const idx = kids.findIndex((c) => c.id === id);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= kids.length) return;
    const res = await swapCategorySortOrders(kids[idx], kids[j]);
    if (res.ok) {
      showSuccess(t("admin_cat_msg_reordered"));
      await refresh();
    }
  };

  const toggleActive = async (id: string, current: boolean) => {
    const res = await updateCategory(id, { is_active: !current });
    if (res.ok) {
      showSuccess(!current ? t("admin_cat_msg_activated") : t("admin_cat_msg_deactivated"));
      await refresh();
    }
  };

  const deleteWithConfirm = async (id: string, back: View) => {
    /* 삭제 확인(L3)은 handleDelete 가 한 번만 띄운다 */
    const ok = await handleDelete(id);
    if (ok) {
      void syncBottomNav();
      setView(back);
      await load();
    }
  };

  /* ───────── render ───────── */

  const ko = language !== "en";
  if (list.length === 0 && (loading || loadError)) {
    return loadError && !loading ? (
      <AdminErrorState ko={ko} code={loadError.code} httpStatus={loadError.httpStatus} onRetry={() => void load()} />
    ) : (
      <AdminLoadingState ko={ko} label={t("common_loading")} />
    );
  }

  return (
    <div className="space-y-4" data-admin>
      <AdminResultBanner
        ko={language !== "en"}
        result={
          bottomNavSyncError
            ? { ok: false, code: bottomNavSyncError, message: t("admin_menu_trade_bottom_nav_sync_failed") }
            : null
        }
        onClose={() => setBottomNavSyncError(null)}
      />
      <AdminPageHeader
        titleKey="admin_menu_trade_mgmt_title"
        descriptionKey="admin_menu_trade_mgmt_subtitle"
        actions={
          view.kind === "list"
            ? {
                primary: (
                  <AdminActionButton variant="primary" onClick={beginRootCreate}>
                    {safeT("admin_menu_trade_add_root")}
                  </AdminActionButton>
                ),
              }
            : {
                secondary: [
                  <AdminActionButton
                    key="back"
                    variant="secondary"
                    onClick={() => {
                      void goList();
                    }}
                  >
                    {safeT("admin_menu_trade_back_list")}
                  </AdminActionButton>,
                ],
              }
        }
      />

      <p className="sam-text-body-secondary text-sam-muted">
        {t("admin_menu_trade_sync_p1")}{" "}
        <span className="font-mono sam-text-helper text-sam-fg">/market/…</span>
        {t("admin_menu_trade_sync_p2")}
        <span className="font-mono sam-text-helper"> /philife</span>
        {t("admin_menu_trade_sync_p3")}{" "}
        <Link href="/admin/menus/main-bottom-nav" className="font-medium text-signature hover:underline">
          {t("admin_menu_main_bottom_nav")}
        </Link>
        {t("admin_menu_trade_sync_p4")}
      </p>

      {supabaseAvailable === false && (
        <div className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-4 py-3 sam-text-body-secondary text-sam-fg">
          <p className="font-medium">{t("admin_cat_supabase_title")}</p>
          <p className="mt-1 text-sam-muted">{t("admin_cat_supabase_body")}</p>
        </div>
      )}

      {formError ? <p className="sam-text-body text-sam-danger">{formError}</p> : null}
      {/* 다시 불러오기 실패 — 직전 목록은 그대로 두고 안내 */}
      {loadError ? (
        <AdminErrorState ko={ko} code={loadError.code} httpStatus={loadError.httpStatus} onRetry={() => void load()} />
      ) : null}

      {/* LIST */}
      {view.kind === "list" ? (
        <section className="rounded-ui-rect border border-sam-border bg-sam-surface">
          <div className="border-b border-sam-border px-3 py-2">
            <h2 className="sam-text-body font-semibold text-sam-fg">{t("admin_menu_trade_items_heading")}</h2>
          </div>
          {roots.length === 0 ? (
            <p className="px-3 py-8 text-center sam-text-body text-sam-muted">{t("admin_menu_table_empty")}</p>
          ) : (
            <ul className="divide-y divide-sam-border-soft">
              {roots.map((r, i) => (
                <li key={r.id}>
                  <AdminActionButton
                    variant="quiet"
                    className="!h-auto w-full !justify-start gap-3 !whitespace-normal !px-3 !py-3 text-left font-normal text-sam-fg hover:no-underline hover:bg-sam-surface-muted/80"
                    onClick={() => {
                      beginRootEditBasics(r);
                      void openRoot(r.id);
                    }}
                  >
                    <CategoryIcon iconKey={r.icon_key} className="h-8 w-8 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="sam-text-body font-medium text-sam-fg">{r.name}</p>
                      <p className="sam-text-xxs text-sam-muted">
                        {r.is_active ? t("admin_menu_status_active") : t("admin_menu_status_inactive")}
                        {" · "}
                        {safeT("admin_menu_trade_option_order", { vars: { n: i + 1 } })}
                        {" · "}
                        {safeT("admin_menu_trade_child_count", { vars: { n: childrenOf(list, r.id).length } })}
                      </p>
                    </div>
                    <span className="text-signature">›</span>
                  </AdminActionButton>
                  {/* 행 버튼 2개 이하 — 순서 이동만. 사용/중지는 주제 상세 「기본 정보」에서 */}
                  <div className="flex gap-1 px-3 pb-2">
                    <AdminActionButton variant="ghost" size="sm" aria-label={translateBy(language, "admin_menu_bottom_move_up")} onClick={() => void moveRoot(r.id, -1)}>
                      ↑
                    </AdminActionButton>
                    <AdminActionButton variant="ghost" size="sm" aria-label={translateBy(language, "admin_menu_bottom_move_down")} onClick={() => void moveRoot(r.id, 1)}>
                      ↓
                    </AdminActionButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {/* ROOT CREATE */}
      {view.kind === "root-create" ? (
        <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <h2 className="sam-text-body font-semibold text-sam-fg">
            {safeT("admin_menu_trade_add_root")}
          </h2>
          <RootBasicsFields
            name={rootName}
            setName={setRootName}
            nameEn={rootNameEn}
            setNameEn={setRootNameEn}
            active={rootActive}
            setActive={setRootActive}
            chip={rootChip}
            setChip={setRootChip}
            launcher={rootLauncher}
            setLauncher={setRootLauncher}
            subtype={rootSubtype}
            setSubtype={setRootSubtype}
            sort={rootSort}
            setSort={setRootSort}
            badgeColor={rootBadgeColor}
            setBadgeColor={setRootBadgeColor}
          />
          <div className="flex flex-wrap gap-2">
            <ConsoleButton variant="primary" disabled={saving} onClick={() => void saveRootCreate()}>
              {t("common_save")}
            </ConsoleButton>
            <ConsoleButton variant="secondary" onClick={() => setView({ kind: "list" })}>
              {t("common_cancel")}
            </ConsoleButton>
          </div>
        </section>
      ) : null}

      {/* ROOT DETAIL */}
      {view.kind === "root" && activeRoot ? (
        <RootDetail
          root={activeRoot}
          childRows={childrenOf(list, activeRoot.id)}
          rootName={rootName}
          setRootName={setRootName}
          rootNameEn={rootNameEn}
          setRootNameEn={setRootNameEn}
          rootActive={rootActive}
          setRootActive={setRootActive}
          rootChip={rootChip}
          setRootChip={setRootChip}
          rootLauncher={rootLauncher}
          setRootLauncher={setRootLauncher}
          rootSubtype={rootSubtype}
          setRootSubtype={setRootSubtype}
          rootSort={rootSort}
          setRootSort={setRootSort}
          rootBadgeColor={rootBadgeColor}
          setRootBadgeColor={setRootBadgeColor}
          saving={saving}
          onSaveBasics={() => void saveRootBasics(activeRoot)}
          onOpenOptions={() => openOptions(activeRoot)}
          onAddChild={() => beginChildCreate(activeRoot)}
          onOpenChild={(c) => beginChildEdit(activeRoot.id, c)}
          onMoveChild={(id, dir) => void moveChild(activeRoot.id, id, dir)}
          onToggleChild={(id, cur) => void toggleActive(id, cur)}
          onDeleteRoot={() => void deleteWithConfirm(activeRoot.id, { kind: "list" })}
        />
      ) : null}

      {/* OPTIONS */}
      {view.kind === "options" && activeRoot ? (
        <section className="space-y-4 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <AdminActionButton
              variant="ghost"
              size="sm"
              onClick={() => {
                void (async () => {
                  if (!(await leaveOptionsIfDirty())) return;
                  setOptionsDirty(false);
                  setView({ kind: "root", id: activeRoot.id });
                  beginRootEditBasics(activeRoot);
                })();
              }}
            >
              ← {activeRoot.name}
            </AdminActionButton>
          </div>
          <CategoryFieldCompositionEditor
            iconKey={activeRoot.icon_key}
            slug={activeRoot.slug}
            value={draftComposition}
            onChange={(next) => {
              setDraftComposition(next);
              setOptionsDirty(true);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <ConsoleButton
              variant="secondary"
              onClick={() => setPreviewOpen(true)}
              disabled={!previewCategory}
            >
              {safeT("admin_menu_trade_preview_cta")}
            </ConsoleButton>
            <ConsoleButton variant="primary" disabled={saving || !optionsDirty} onClick={() => void saveOptions()}>
              {t("common_save")}
            </ConsoleButton>
          </div>
          {previewCategory ? (
            <TradeMenuWritePreviewSheet
              open={previewOpen}
              category={previewCategory}
              onClose={() => setPreviewOpen(false)}
            />
          ) : null}
        </section>
      ) : null}

      {/* CHILD create/edit */}
      {(view.kind === "child-create" || view.kind === "child") && activeRoot ? (
        <ChildEditor
          root={activeRoot}
          child={
            view.kind === "child" ? list.find((c) => c.id === view.childId) ?? null : null
          }
          name={childName}
          setName={setChildName}
          nameEn={childNameEn}
          setNameEn={setChildNameEn}
          active={childActive}
          setActive={setChildActive}
          sort={childSort}
          setSort={setChildSort}
          saving={saving}
          onSave={() =>
            void saveChild(
              activeRoot,
              view.kind === "child" ? list.find((c) => c.id === view.childId) : undefined
            )
          }
          onCancel={() => {
            beginRootEditBasics(activeRoot);
            setView({ kind: "root", id: activeRoot.id });
          }}
          onDelete={
            view.kind === "child"
              ? () =>
                  void deleteWithConfirm(view.childId, {
                    kind: "root",
                    id: activeRoot.id,
                  })
              : undefined
          }
        />
      ) : null}
    </div>
  );
}

function RootBasicsFields({
  name,
  setName,
  nameEn,
  setNameEn,
  active,
  setActive,
  chip,
  setChip,
  launcher,
  setLauncher,
  subtype,
  setSubtype,
  sort,
  setSort,
  badgeColor,
  setBadgeColor,
  previewLabel,
}: {
  name: string;
  setName: (v: string) => void;
  nameEn: string;
  setNameEn: (v: string) => void;
  active: boolean;
  setActive: (v: boolean) => void;
  chip: boolean;
  setChip: (v: boolean) => void;
  launcher: boolean;
  setLauncher: (v: boolean) => void;
  subtype: string;
  setSubtype: (v: string) => void;
  sort: number;
  setSort: (v: number) => void;
  badgeColor: string;
  setBadgeColor: (v: string) => void;
  previewLabel?: string;
}) {
  const { t, safeT } = useI18n();
  const badgeHexValid = !badgeColor.trim() || /^#[0-9A-Fa-f]{6}$/.test(badgeColor.trim());
  return (
    <div className="space-y-3">
      <div>
        <label className="block sam-text-body-secondary font-medium text-sam-fg">
          {safeT("admin_menu_trade_label_name")}
        </label>
        <input
          className={`mt-1 w-full ${Sam.input.base}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </div>
      <div>
        <label className="block sam-text-body-secondary font-medium text-sam-fg">
          {t("admin_menu_trade_label_name_en")}
        </label>
        <input
          className={`mt-1 w-full ${Sam.input.base}`}
          value={nameEn}
          onChange={(e) => setNameEn(e.target.value)}
          required
        />
      </div>
      <div>
        <label className="block sam-text-body-secondary font-medium text-sam-fg">
          {safeT("admin_menu_trade_label_type")}
        </label>
        <select
          className={`mt-1 w-full ${Sam.input.select}`}
          value={subtype}
          onChange={(e) => setSubtype(e.target.value)}
        >
          {TRADE_SUBTYPE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {t(o.labelKey)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block sam-text-body-secondary font-medium text-sam-fg">
          {safeT("admin_menu_trade_label_badge_color")}
        </label>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <input
            type="color"
            className="h-9 w-12 rounded-ui-rect border border-sam-border"
            value={badgeHexValid && badgeColor.trim() ? badgeColor.trim() : TRADE_TOPIC_BADGE_PICKER_START_HEX}
            onChange={(e) => setBadgeColor(e.target.value.toUpperCase())}
            aria-label={t("admin_rv2_menu_badge_color")}
          />
          <input
            className={`w-32 ${Sam.input.base}`}
            value={badgeColor}
            placeholder="#RRGGBB"
            onChange={(e) => setBadgeColor(e.target.value)}
          />
          <AdminActionButton variant="ghost" size="sm" onClick={() => setBadgeColor("")}>
            {safeT("admin_menu_trade_badge_color_clear")}
          </AdminActionButton>
          <TradeTopicBadge label={previewLabel || name || "—"} color={badgeHexValid ? badgeColor.trim() : null} />
        </div>
        {!badgeHexValid ? (
          <p className="mt-1 sam-text-helper text-sam-danger">#RRGGBB</p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 sam-text-body">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t("admin_menu_status_active")}
        </label>
        <label className="flex items-center gap-2 sam-text-body">
          <input type="checkbox" checked={chip} onChange={(e) => setChip(e.target.checked)} />
          {safeT("admin_menu_trade_label_chip")}
        </label>
        <label className="flex items-center gap-2 sam-text-body">
          <input type="checkbox" checked={launcher} onChange={(e) => setLauncher(e.target.checked)} />
          {safeT("admin_menu_trade_label_launcher")}
        </label>
        <label className="flex items-center gap-2 sam-text-body">
          {safeT("admin_menu_trade_label_sort")}
          <input
            type="number"
            className="w-20 rounded border border-sam-border px-2 py-1"
            value={sort}
            onChange={(e) => setSort(Number(e.target.value) || 0)}
          />
        </label>
      </div>
    </div>
  );
}

function RootDetail({
  root,
  childRows,
  rootName,
  setRootName,
  rootNameEn,
  setRootNameEn,
  rootActive,
  setRootActive,
  rootChip,
  setRootChip,
  rootLauncher,
  setRootLauncher,
  rootSubtype,
  setRootSubtype,
  rootSort,
  setRootSort,
  rootBadgeColor,
  setRootBadgeColor,
  saving,
  onSaveBasics,
  onOpenOptions,
  onAddChild,
  onOpenChild,
  onMoveChild,
  onToggleChild,
  onDeleteRoot,
}: {
  root: CategoryWithSettings;
  childRows: CategoryWithSettings[];
  rootName: string;
  setRootName: (v: string) => void;
  rootNameEn: string;
  setRootNameEn: (v: string) => void;
  rootActive: boolean;
  setRootActive: (v: boolean) => void;
  rootChip: boolean;
  setRootChip: (v: boolean) => void;
  rootLauncher: boolean;
  setRootLauncher: (v: boolean) => void;
  rootSubtype: string;
  setRootSubtype: (v: string) => void;
  rootSort: number;
  setRootSort: (v: number) => void;
  rootBadgeColor: string;
  setRootBadgeColor: (v: string) => void;
  saving: boolean;
  onSaveBasics: () => void;
  onOpenOptions: () => void;
  onAddChild: () => void;
  onOpenChild: (c: CategoryWithSettings) => void;
  onMoveChild: (id: string, dir: -1 | 1) => void;
  onToggleChild: (id: string, current: boolean) => void;
  onDeleteRoot: () => void;
}) {
  const { t, safeT, language } = useI18n();
  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
        <h2 className="sam-text-section-title font-semibold text-sam-fg">{root.name}</h2>
        <p className="sam-text-body-secondary text-sam-muted">
          {safeT("admin_menu_trade_basics")}
        </p>
        <RootBasicsFields
          name={rootName || root.name}
          setName={setRootName}
          nameEn={rootNameEn}
          setNameEn={setRootNameEn}
          active={rootActive}
          setActive={setRootActive}
          chip={rootChip}
          setChip={setRootChip}
          launcher={rootLauncher}
          setLauncher={setRootLauncher}
          subtype={rootSubtype}
          setSubtype={setRootSubtype}
          sort={rootSort}
          setSort={setRootSort}
          badgeColor={rootBadgeColor}
          setBadgeColor={setRootBadgeColor}
        />
        <div className="flex flex-wrap gap-2">
          {/* 이 화면의 주 동작은 「등록 옵션」 저장 — 기본 정보 저장은 보조 (화면당 primary 1개) */}
          <ConsoleButton variant="secondary" disabled={saving} onClick={onSaveBasics}>
            {t("common_save")}
          </ConsoleButton>
          <ConsoleButton variant="danger" onClick={onDeleteRoot}>
            {safeT("admin_menu_trade_delete_root")}
          </ConsoleButton>
        </div>
      </section>

      <section className="rounded-ui-rect border border-sam-border bg-sam-surface">
        <div className="flex items-center justify-between border-b border-sam-border px-3 py-2">
          <h3 className="sam-text-body font-semibold text-sam-fg">
            {safeT("admin_menu_th_subtopic_list")}
          </h3>
          <ConsoleButton variant="secondary" size="sm" onClick={onAddChild}>
            {t("admin_menu_subtopic_add")}
          </ConsoleButton>
        </div>
        {childRows.length === 0 ? (
          <p className="px-3 py-6 text-center sam-text-body text-sam-muted">
            {safeT("admin_menu_trade_child_empty")}
          </p>
        ) : (
          <ul className="divide-y divide-sam-border-soft">
            {childRows.map((c) => (
              <li key={c.id} className="flex items-center gap-2 px-3 py-2">
                <AdminActionButton
                  variant="quiet"
                  className="!h-auto min-w-0 flex-1 !justify-start !px-0 text-left font-normal hover:no-underline"
                  onClick={() => onOpenChild(c)}
                >
                  <span className="sam-text-body font-medium text-sam-fg">{c.name}</span>
                  <span className="ml-2 sam-text-xxs text-sam-muted">
                    {c.is_active ? t("admin_menu_status_active") : t("admin_menu_status_inactive")}
                  </span>
                </AdminActionButton>
                <AdminActionButton variant="quiet" size="sm" aria-label={translateBy(language, "admin_menu_bottom_move_up")} onClick={() => onMoveChild(c.id, -1)}>
                  ↑
                </AdminActionButton>
                <AdminActionButton variant="quiet" size="sm" aria-label={translateBy(language, "admin_menu_bottom_move_down")} onClick={() => onMoveChild(c.id, 1)}>
                  ↓
                </AdminActionButton>
                <AdminActionButton variant="ghost" size="sm" onClick={() => onToggleChild(c.id, c.is_active)}>
                  {c.is_active ? t("admin_menu_status_inactive") : t("admin_menu_status_active")}
                </AdminActionButton>
                <span className="text-signature">›</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AdminActionButton
        variant="secondary"
        className="!h-auto w-full !justify-between !px-3 !py-3"
        onClick={onOpenOptions}
      >
        <span className="sam-text-body font-semibold text-sam-fg">
          {safeT("admin_menu_trade_options_heading")}
        </span>
        <span className="text-signature">›</span>
      </AdminActionButton>
    </div>
  );
}

function ChildEditor({
  root,
  child,
  name,
  setName,
  nameEn,
  setNameEn,
  active,
  setActive,
  sort,
  setSort,
  saving,
  onSave,
  onCancel,
  onDelete,
}: {
  root: CategoryWithSettings;
  child: CategoryWithSettings | null;
  name: string;
  setName: (v: string) => void;
  nameEn: string;
  setNameEn: (v: string) => void;
  active: boolean;
  setActive: (v: boolean) => void;
  sort: number;
  setSort: (v: number) => void;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const { t, safeT } = useI18n();
  return (
    <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
      <AdminActionButton variant="ghost" size="sm" onClick={onCancel}>
        ← {root.name}
      </AdminActionButton>
      <h2 className="sam-text-body font-semibold text-sam-fg">
        {child ? t("admin_menu_subtopic_form_edit") : t("admin_menu_subtopic_form_add")}
      </h2>
      <div>
        <label className="block sam-text-body-secondary font-medium">{t("admin_menu_subtopic_label_name")}</label>
        <input
          className={`mt-1 w-full ${Sam.input.base}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div>
        <label className="block sam-text-body-secondary font-medium">{t("admin_menu_trade_label_name_en")}</label>
        <input
          className={`mt-1 w-full ${Sam.input.base}`}
          value={nameEn}
          onChange={(e) => setNameEn(e.target.value)}
          required
        />
      </div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t("admin_menu_status_active")}
        </label>
        <label className="flex items-center gap-2">
          {t("admin_menu_subtopic_label_sort")}
          <input
            type="number"
            className="w-20 rounded border border-sam-border px-2 py-1"
            value={sort}
            onChange={(e) => setSort(Number(e.target.value) || 0)}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <ConsoleButton variant="primary" disabled={saving} onClick={onSave}>
          {t("common_save")}
        </ConsoleButton>
        <ConsoleButton variant="secondary" onClick={onCancel}>
          {t("common_cancel")}
        </ConsoleButton>
        {onDelete ? (
          <ConsoleButton variant="danger" onClick={onDelete}>
            {safeT("admin_menu_trade_delete_child")}
          </ConsoleButton>
        ) : null}
      </div>
    </section>
  );
}
