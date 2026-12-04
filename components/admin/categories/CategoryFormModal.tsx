"use client";

import { useCallback, useEffect, useState } from "react";
import type { CategoryWithSettings, CategoryType, QuickCreateGroup } from "@/lib/categories/types";
import {
  POST_TYPE_OPTIONS,
  MENU_TYPE_OPTIONS,
  CATEGORY_TYPE_DEFAULT_SETTINGS,
  TRADE_SUBTYPE_OPTIONS,
  TRADE_SUBTYPE_PRESET_VALUES,
  COMMUNITY_SKIN_OPTIONS,
} from "@/lib/types/category";
import { categorySlugErrorKey, validateSlugFormat } from "@/lib/categories/validateSlug";
import { checkSlugAvailable } from "@/lib/categories/admin/checkSlugAvailable";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  adminCategoryTypeLabelKey,
  adminCommunitySkinLabelKey,
  adminMenuTypeLabelKey,
  adminPostTypeLabelKey,
  adminTradeSubtypeLabelKey,
} from "@/lib/admin/categories/admin-category-label-keys";
import { CategoryMenuIconPicker } from "@/components/admin/categories/CategoryMenuIconPicker";
import { CategoryFieldCompositionEditor } from "@/components/admin/categories/CategoryFieldCompositionEditor";
import { DibayDialog } from "@/components/ui/dibay-overlay";
import { AdminFormSheetSaveBar } from "@/components/admin/AdminFormSheet";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";

function slugifyForIconKey(s: string): string {
  const v = s
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return v || "custom";
}

export interface CategoryFormPayload {
  name: string;
  name_en?: string | null;
  slug: string;
  icon_key: string;
  type: CategoryType;
  sort_order: number;
  is_active: boolean;
  description: string | null;
  quick_create_enabled: boolean;
  quick_create_group: QuickCreateGroup | null;
  quick_create_order: number;
  show_in_home_chips: boolean;
}

export interface CategoryFormSettingsPayload {
  can_write: boolean;
  has_price: boolean;
  has_chat: boolean;
  has_location: boolean;
  has_direct_deal: boolean;
  has_free_share: boolean;
  post_type: string;
  /** null = use Product seed; object = Admin overlay */
  field_composition?: unknown | null;
}

/** "menu" = 메뉴 관리용. forceType = 중고/동네생활 메뉴 페이지에서 해당 타입만 고정 */
interface CategoryFormModalProps {
  category?: CategoryWithSettings | null;
  nextSortOrder?: number;
  mode?: "menu";
  /** 중고거래 폼 페이지: "trade", 게시판 폼 페이지: "community" → 타입 선택 숨기고 해당 타입만 사용 */
  forceType?: "trade" | "community";
  onSave: (payload: CategoryFormPayload, settings: CategoryFormSettingsPayload) => void | Promise<void>;
  onDelete?: () => void;
  onClose: () => void;
}

export function CategoryFormModal({
  category,
  nextSortOrder = 0,
  mode,
  forceType,
  onSave,
  onDelete,
  onClose,
}: CategoryFormModalProps) {
  const { t } = useI18n();
  const isMenuMode = mode === "menu";
  const fixedType = forceType;
  const [name, setName] = useState(category?.name ?? "");
  const [name_en, setNameEn] = useState(category?.name_en ?? "");
  const [slug, setSlug] = useState(category?.slug ?? "");
  const [icon_key, setIconKey] = useState(category?.icon_key ?? "default");
  const [type, setType] = useState<CategoryType>(category?.type ?? (fixedType as CategoryType) ?? "trade");
  const [tradeSubtype, setTradeSubtype] = useState(
    category?.type === "trade" && TRADE_SUBTYPE_PRESET_VALUES.includes(category?.icon_key ?? "")
      ? category.icon_key
      : category?.type === "trade" && category?.icon_key
        ? "__custom__"
        : "general"
  );
  const [customTradeSubtype, setCustomTradeSubtype] = useState(
    category?.type === "trade" && category?.icon_key && !TRADE_SUBTYPE_PRESET_VALUES.includes(category.icon_key)
      ? category.icon_key
      : ""
  );
  const [communitySkin, setCommunitySkin] = useState(
    category?.type === "community" && COMMUNITY_SKIN_OPTIONS.some((o) => o.value === category?.icon_key)
      ? category.icon_key
      : "basic"
  );
  const [sort_order, setSortOrder] = useState(category?.sort_order ?? nextSortOrder);
  const [is_active, setIsActive] = useState(category?.is_active ?? true);
  const [description, setDescription] = useState(category?.description ?? "");
  const [can_write, setCanWrite] = useState(category?.settings?.can_write ?? true);
  const [has_price, setHasPrice] = useState(category?.settings?.has_price ?? false);
  const [has_chat, setHasChat] = useState(category?.settings?.has_chat ?? false);
  const [has_location, setHasLocation] = useState(category?.settings?.has_location ?? false);
  const [has_direct_deal, setHasDirectDeal] = useState(category?.settings?.has_direct_deal ?? true);
  const [has_free_share, setHasFreeShare] = useState(category?.settings?.has_free_share ?? true);
  const [post_type, setPostType] = useState(category?.settings?.post_type ?? "normal");
  const [fieldComposition, setFieldComposition] = useState<unknown | null>(
    category?.settings?.field_composition ?? null
  );
  /** 신규 최상위 메뉴는 기본으로 플로팅 글쓰기 런처에 포함(어드민에서 따로 켤 필요 없음). */
  const [quick_create_enabled, setQuickCreateEnabled] = useState(
    category ? (category.quick_create_enabled ?? false) : true
  );
  const [quick_create_group, setQuickCreateGroup] = useState<QuickCreateGroup | null>(category?.quick_create_group ?? null);
  const [quick_create_order, setQuickCreateOrder] = useState(category?.quick_create_order ?? 0);
  const [show_in_home_chips, setShowInHomeChips] = useState(category?.show_in_home_chips ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [slugError, setSlugError] = useState<string | null>(null);

  useEffect(() => {
    if (category) {
      setName(category.name);
      setNameEn(category.name_en ?? "");
      setSlug(category.slug);
      setIconKey(category.icon_key);
      setType(category.type);
      setSortOrder(category.sort_order);
      setIsActive(category.is_active);
      setDescription(category.description ?? "");
      setCanWrite(category.settings?.can_write ?? true);
      setHasPrice(category.settings?.has_price ?? false);
      setHasChat(category.settings?.has_chat ?? false);
      setHasLocation(category.settings?.has_location ?? false);
      setHasDirectDeal(category.settings?.has_direct_deal ?? true);
      setHasFreeShare(category.settings?.has_free_share ?? true);
      setPostType(category.settings?.post_type ?? "normal");
      setFieldComposition(category.settings?.field_composition ?? null);
      setQuickCreateEnabled(category.quick_create_enabled ?? false);
      setQuickCreateGroup(category.quick_create_group ?? null);
      setQuickCreateOrder(category.quick_create_order ?? 0);
      setShowInHomeChips(category.show_in_home_chips ?? true);
      if (isMenuMode) {
        if (category.type === "service" || category.type === "feature") {
          setType("trade");
        }
        if (category.type === "trade" && TRADE_SUBTYPE_PRESET_VALUES.includes(category.icon_key ?? "")) {
          setTradeSubtype(category.icon_key);
        } else if (category.type === "trade" && category.icon_key) {
          setTradeSubtype("__custom__");
          setCustomTradeSubtype(category.icon_key);
        } else if (category.type === "trade") {
          setTradeSubtype("general");
        }
        if (category.type === "community" && COMMUNITY_SKIN_OPTIONS.some((o) => o.value === category.icon_key)) {
          setCommunitySkin(category.icon_key);
        } else if (category.type === "community") {
          setCommunitySkin("basic");
        }
      }
    } else {
      setSortOrder(nextSortOrder);
      if (fixedType) setType(fixedType);
      const t = fixedType ?? type;
      const def = CATEGORY_TYPE_DEFAULT_SETTINGS[t as CategoryType];
      setCanWrite(def.can_write);
      setHasPrice(def.has_price);
      setHasChat(def.has_chat);
      setHasLocation(def.has_location);
      setPostType(def.post_type);
      setQuickCreateEnabled(true);
      setQuickCreateGroup(null);
      setQuickCreateOrder(0);
      setShowInHomeChips(true);
    }
  }, [category, nextSortOrder, isMenuMode, fixedType]);

  const handleTypeChange = useCallback(
    (newType: CategoryType) => {
      setType(newType);
      const def = CATEGORY_TYPE_DEFAULT_SETTINGS[newType];
      setCanWrite(def.can_write);
      setHasPrice(def.has_price);
      setHasChat(def.has_chat);
      setHasLocation(def.has_location);
      setPostType(def.post_type);
      if (isMenuMode) {
        if (newType === "trade") setIconKey(tradeSubtype);
        else if (newType === "community") setIconKey(communitySkin);
      }
    },
    [isMenuMode, tradeSubtype, communitySkin]
  );

  /** CUT A2 — 옵션(field_composition)은 거래 주제(루트)에서만 편집. 하위 카테고리 overlay는 A1 reader가 무시한다. */
  const isTradeOptionRoot = (fixedType === "trade" || type === "trade") && !category?.parent_id;

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setSlugError(null);
      const slugTrim = slug.trim();
      if (!name.trim() || !slugTrim) return;

      const formatCheck = validateSlugFormat(slugTrim);
      if (!formatCheck.ok) {
        setSlugError(t(categorySlugErrorKey(formatCheck.error)));
        return;
      }
      const slugCheck = await checkSlugAvailable(slugTrim, category?.id);
      if (!slugCheck.available) {
        setSlugError(t(categorySlugErrorKey(slugCheck.error)));
        return;
      }

      if (isMenuMode && (type === "trade" || fixedType === "trade") && tradeSubtype === "__custom__" && !customTradeSubtype.trim()) {
        setSlugError(t("admin_cat_err_custom_subtype"));
        return;
      }

      setSubmitting(true);
      try {
        const resolvedType = (fixedType ?? type) as CategoryType;
        const resolvedIconKey = isMenuMode
          ? resolvedType === "trade"
            ? tradeSubtype === "__custom__"
              ? slugifyForIconKey(customTradeSubtype.trim() || "custom")
              : tradeSubtype
            : resolvedType === "community"
              ? communitySkin
              : icon_key
          : icon_key;
        await onSave(
          {
            name: name.trim(),
            name_en: name_en.trim() || null,
            slug: slugTrim,
            icon_key: resolvedIconKey,
            type: resolvedType,
            sort_order,
            is_active,
            description: description.trim() || null,
            quick_create_enabled,
            quick_create_group,
            quick_create_order,
            show_in_home_chips,
          },
          {
            can_write,
            has_price,
            has_chat,
            has_location,
            has_direct_deal,
            has_free_share,
            post_type,
            ...(isTradeOptionRoot ? { field_composition: fieldComposition } : {}),
          }
        );
        onClose();
      } finally {
        setSubmitting(false);
      }
    },
    [
      name,
      name_en,
      slug,
      icon_key,
      type,
      sort_order,
      is_active,
      description,
      quick_create_enabled,
      quick_create_group,
      quick_create_order,
      show_in_home_chips,
      can_write,
      has_price,
      has_chat,
      has_location,
      has_direct_deal,
      has_free_share,
      post_type,
      fieldComposition,
      isTradeOptionRoot,
      category?.id,
      category?.parent_id,
      onSave,
      onClose,
      isMenuMode,
      fixedType,
      type,
      tradeSubtype,
      customTradeSubtype,
      communitySkin,
      t,
    ]
  );

  const isCreate = !category;

  const formTitle = isCreate
    ? isMenuMode
      ? t("admin_cat_menu_add")
      : t("admin_cat_form_add")
    : isMenuMode
      ? t("admin_cat_menu_edit")
      : t("admin_cat_form_edit");

  return (
    <DibayDialog open onClose={onClose} dismissible title={formTitle}>
        <form id="admin-category-form" onSubmit={handleSubmit} className="mt-2 max-h-[min(70vh,520px)] space-y-4 overflow-y-auto">
          <div>
            <label className="block sam-text-body-secondary font-medium text-sam-fg">{t("admin_cat_label_name")}</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
              required
            />
          </div>
          <div>
            <label className="block sam-text-body-secondary font-medium text-sam-fg">
              {t("admin_stores_app_taxonomy_ph_name_en")}
            </label>
            <input
              type="text"
              value={name_en}
              onChange={(e) => setNameEn(e.target.value)}
              placeholder={t("admin_stores_app_taxonomy_ph_name_en")}
              className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
            />
          </div>
          <div>
            <label className="block sam-text-body-secondary font-medium text-sam-fg">{t("admin_cat_label_slug")}</label>
            <input
              type="text"
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
                setSlugError(null);
              }}
              placeholder={t("admin_rv2_category_slug_placeholder")}
              className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
              required
            />
            {slugError && <p className="mt-1 sam-text-helper text-sam-danger">{slugError}</p>}
          </div>
          {!isMenuMode && (
            <div>
              <label className="block sam-text-body-secondary font-medium text-sam-fg">{t("admin_cat_label_icon")}</label>
              <input
                type="text"
                value={icon_key}
                onChange={(e) => setIconKey(e.target.value)}
                className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
              />
            </div>
          )}
          {(!isMenuMode || !fixedType) && (
            <div>
              <label className="block sam-text-body-secondary font-medium text-sam-fg">{t("admin_cat_label_type")}</label>
              <select
                value={type}
                onChange={(e) => handleTypeChange(e.target.value as CategoryType)}
                className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
              >
                {isMenuMode
                  ? MENU_TYPE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {t(adminMenuTypeLabelKey(o.value))}
                      </option>
                    ))
                  : (["trade", "service", "community", "feature"] as const).map((typ) => (
                      <option key={typ} value={typ}>
                        {t(adminCategoryTypeLabelKey(typ))}
                      </option>
                    ))}
              </select>
            </div>
          )}
          {isMenuMode && (type === "trade" || fixedType === "trade") && (
            <div>
              <label className="block sam-text-body-secondary font-medium text-sam-fg">{t("admin_cat_label_subtype")}</label>
              <select
                value={tradeSubtype}
                onChange={(e) => {
                  const v = e.target.value;
                  setTradeSubtype(v);
                  if (v !== "__custom__") setIconKey(v);
                  else if (customTradeSubtype.trim()) setIconKey(slugifyForIconKey(customTradeSubtype));
                }}
                className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
              >
                {TRADE_SUBTYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {t(adminTradeSubtypeLabelKey(o.value))}
                  </option>
                ))}
              </select>
              {tradeSubtype === "__custom__" && (
                <input
                  type="text"
                  value={customTradeSubtype}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustomTradeSubtype(v);
                    setIconKey(v.trim() ? slugifyForIconKey(v) : "__custom__");
                  }}
                  placeholder={t("admin_cat_subtype_ph")}
                  className="mt-2 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
                />
              )}
              <p className="mt-1 sam-text-xxs text-sam-muted">{t("admin_cat_subtype_hint")}</p>
              {tradeSubtype !== "__custom__" ? (
                <div className="mt-3">
                  <CategoryMenuIconPicker
                    variant="trade"
                    value={tradeSubtype}
                    onChange={(v) => {
                      setTradeSubtype(v);
                      setIconKey(v);
                    }}
                  />
                </div>
              ) : null}
            </div>
          )}
          {isMenuMode && (type === "community" || fixedType === "community") && (
            <div>
              <label className="block sam-text-body-secondary font-medium text-sam-fg">{t("admin_cat_label_skin")}</label>
              <select
                value={communitySkin}
                onChange={(e) => {
                  const v = e.target.value;
                  setCommunitySkin(v);
                  setIconKey(v);
                }}
                className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
              >
                {COMMUNITY_SKIN_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {t(adminCommunitySkinLabelKey(o.value))}
                  </option>
                ))}
              </select>
              <div className="mt-3">
                <CategoryMenuIconPicker
                  variant="community"
                  value={communitySkin}
                  onChange={(v) => {
                    setCommunitySkin(v);
                    setIconKey(v);
                  }}
                />
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block sam-text-body-secondary font-medium text-sam-fg">{t("admin_cat_label_sort")}</label>
              <input
                type="number"
                min={0}
                value={sort_order}
                onChange={(e) => setSortOrder(parseInt(e.target.value, 10) || 0)}
                className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={is_active} onChange={(e) => setIsActive(e.target.checked)} className="rounded" />
                <span className="sam-text-body-secondary text-sam-fg">{t("admin_cat_label_active")}</span>
              </label>
            </div>
          </div>
          <div>
            <label className="block sam-text-body-secondary font-medium text-sam-fg">{t("admin_cat_label_desc")}</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
            />
          </div>
          <div className="border-t border-sam-border-soft pt-4">
            <p className="mb-2 sam-text-body-secondary font-medium text-sam-fg">
              {isMenuMode ? t("admin_cat_section_web_quick") : t("admin_cat_section_quick")}
            </p>
            <div className="space-y-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={show_in_home_chips}
                  onChange={(e) => setShowInHomeChips(e.target.checked)}
                  className="rounded"
                />
                <span className="sam-text-body-secondary text-sam-fg">
                  {isMenuMode ? t("admin_cat_chip_menu") : t("admin_cat_chip_home")}
                </span>
              </label>
              {isMenuMode && (
                <p className="sam-text-xxs text-sam-muted">{t("admin_cat_chip_menu_hint")}</p>
              )}
              {!isMenuMode && (
                <p className="sam-text-xxs text-sam-muted">{t("admin_cat_chip_off_hint")}</p>
              )}
              <div className="border-t border-sam-border-soft pt-3 mt-2">
                <span className="block sam-text-helper font-medium text-sam-muted mb-1">{t("admin_cat_floating_title")}</span>
                <p className="mb-2 sam-text-xxs leading-relaxed text-sam-muted">{t("admin_cat_floating_hint")}</p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={quick_create_enabled}
                    onChange={(e) => setQuickCreateEnabled(e.target.checked)}
                    className="rounded"
                  />
                  <span className="sam-text-body-secondary text-sam-fg">{t("admin_cat_launcher_show")}</span>
                </label>
                <div className="mt-2">
                  <label className="block sam-text-helper text-sam-muted">{t("admin_cat_launcher_group")}</label>
                  <select
                    value={quick_create_group ?? ""}
                    onChange={(e) => setQuickCreateGroup((e.target.value || null) as QuickCreateGroup | null)}
                    className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
                  >
                    <option value="">{t("admin_cat_launcher_group_none")}</option>
                    <option value="content">{t("admin_cat_launcher_group_content")}</option>
                    <option value="trade">{t("admin_cat_launcher_group_trade")}</option>
                  </select>
                  <p className="mt-0.5 sam-text-xxs text-sam-meta">{t("admin_cat_launcher_group_hint")}</p>
                </div>
                <div className="mt-2">
                  <label className="block sam-text-helper text-sam-muted">{t("admin_cat_launcher_order")}</label>
                  <input
                    type="number"
                    min={0}
                    value={quick_create_order}
                    onChange={(e) => setQuickCreateOrder(parseInt(e.target.value, 10) || 0)}
                    className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
                  />
                </div>
              </div>
            </div>
          </div>
          <div className="border-t border-sam-border-soft pt-4">
            <p className="mb-2 sam-text-body-secondary font-medium text-sam-fg">{t("admin_cat_features_title")}</p>
            <div className="space-y-2">
              <LabelCheck checked={can_write} onChange={setCanWrite} label={t("admin_cat_feat_write")} />
              <LabelCheck checked={has_price} onChange={setHasPrice} label={t("admin_cat_feat_price")} />
              <LabelCheck checked={has_chat} onChange={setHasChat} label={t("admin_cat_feat_chat")} />
              <LabelCheck checked={has_location} onChange={setHasLocation} label={t("admin_cat_feat_location")} />
              <LabelCheck checked={has_direct_deal} onChange={setHasDirectDeal} label={t("admin_cat_feat_direct")} />
              <LabelCheck checked={has_free_share} onChange={setHasFreeShare} label={t("admin_cat_feat_free")} />
              <div>
                <label className="block sam-text-helper text-sam-muted">post_type</label>
                <select
                  value={post_type}
                  onChange={(e) => setPostType(e.target.value)}
                  className="mt-1 w-full rounded border border-sam-border px-3 py-2 sam-text-body"
                >
                  {POST_TYPE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(adminPostTypeLabelKey(o.value))}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          {isTradeOptionRoot && (
            <div className="border-t border-sam-border-soft pt-4">
              <CategoryFieldCompositionEditor
                iconKey={
                  isMenuMode
                    ? tradeSubtype === "__custom__"
                      ? slugifyForIconKey(customTradeSubtype.trim() || "custom")
                      : tradeSubtype
                    : icon_key
                }
                slug={slug}
                value={fieldComposition}
                onChange={setFieldComposition}
              />
            </div>
          )}
          <div className="pt-4">
            <AdminFormSheetSaveBar
              onCancel={onClose}
              cancelLabel={t("common_cancel")}
              formId="admin-category-form"
              saving={submitting}
              saveLabel={submitting ? t("admin_cat_saving") : t("common_save")}
              actions={
                !isCreate && onDelete ? (
                  <AdminActionButton variant="danger" onClick={onDelete}>
                    {t("admin_cat_delete")}
                  </AdminActionButton>
                ) : null
              }
            />
          </div>
        </form>
    </DibayDialog>
  );
}

function LabelCheck({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="rounded" />
      <span className="sam-text-body-secondary text-sam-fg">{label}</span>
    </label>
  );
}
