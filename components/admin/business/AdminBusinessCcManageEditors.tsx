"use client";

import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { dibayAlert } from "@/components/ui/dibay-overlay";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import {
  adminConflictReloadedMessage,
  adminOperatorErrorMessage,
} from "@/lib/admin/operator-ux/operator-labels";
import { isAdminConflictErrorCode } from "@/lib/admin/concurrency/admin-expected-updated-at";
import { coerceBusinessHoursRecord } from "@/lib/stores/coerce-business-hours-json";
import { applyAutoBusinessHoursToRecord } from "@/lib/stores/serialize-store-business-hours-json";
import {
  normalizeHHMM,
  readAutoBusinessHoursEnabled,
  readAutoHoursFormFields,
  readBreakHoursFormFields,
  STORE_AUTO_TIMEZONE_OPTIONS,
} from "@/lib/stores/store-auto-hours";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import type { AdminStoreReviewRow } from "@/components/admin/stores/admin-store-review-model";
import type { BusinessCcFeeSnapshot } from "@/lib/admin-business/load-business-control-center-detail";
import type { DeliveryStoreDistanceMode } from "@/lib/delivery/delivery-ops-settings";
import { AdminDeliveryServiceAreaEditor } from "@/components/admin/business/AdminDeliveryServiceAreaEditor";
import { resolveEffectiveStoreDeliveryRadiusKm } from "@/lib/delivery/store-delivery-radius";

type TaxonomyCat = { id: string; name: string; is_active?: boolean | null };
type TaxonomyTopic = {
  id: string;
  name: string;
  store_category_id: string;
  is_active?: boolean | null;
};

const inputClass =
  "w-full rounded border border-sam-border bg-sam-app px-2.5 py-1.5 sam-text-body text-sam-fg";

export function AdminBusinessCcTaxonomyEditor({
  store,
  busy,
  onSaved,
}: {
  store: AdminStoreReviewRow;
  busy?: boolean;
  onSaved: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [cats, setCats] = useState<TaxonomyCat[]>([]);
  const [topics, setTopics] = useState<TaxonomyTopic[]>([]);
  /** E-7 (DIPICK 최종 감사): 업종 목록 조회 실패를 삼키지 않는다 — 오류 + 다시 시도, 실패 중에는 저장 막음 */
  const [taxonomyError, setTaxonomyError] = useState<string | null>(null);
  const [taxonomyReloadKey, setTaxonomyReloadKey] = useState(0);
  const [categoryId, setCategoryId] = useState(store.store_category_id ?? "");
  const [topicId, setTopicId] = useState(store.store_topic_id ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setCategoryId(store.store_category_id ?? "");
    setTopicId(store.store_topic_id ?? "");
  }, [store.id, store.store_category_id, store.store_topic_id]);

  useEffect(() => {
    let cancelled = false;
    setTaxonomyError(null);
    void fetch("/api/admin/stores/taxonomy", { credentials: "include", cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          categories?: TaxonomyCat[];
          topics?: TaxonomyTopic[];
        } | null;
        if (cancelled) return;
        if (!j?.ok) {
          setTaxonomyError(
            typeof j?.error === "string" && /^[a-z0-9_]+$/.test(j.error)
              ? j.error
              : r.status === 403
                ? "forbidden"
                : "load_failed"
          );
          return;
        }
        setCats(Array.isArray(j.categories) ? j.categories : []);
        setTopics(Array.isArray(j.topics) ? j.topics : []);
      })
      .catch(() => {
        if (!cancelled) setTaxonomyError("network_error");
      });
    return () => {
      cancelled = true;
    };
  }, [taxonomyReloadKey]);

  const topicOptions = useMemo(
    () => topics.filter((tp) => !categoryId || tp.store_category_id === categoryId),
    [topics, categoryId]
  );

  const save = async () => {
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_biz_save_category"),
      confirmLabel: t("common_save"),
    });
    if (!confirmed.ok) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(store.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_store_taxonomy",
          store_category_id: categoryId || null,
          store_topic_id: topicId || null,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        await dibayAlert({ title: adminOperatorErrorMessage(j.error ?? "update_failed", ko) });
        return;
      }
      await dibayAlert({ title: t("admin_biz_saved") });
      onSaved();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 border-t border-sam-border-soft pt-3">
      <p className="sam-text-helper font-medium text-sam-fg">{t("admin_biz_manage_taxonomy")}</p>
      {taxonomyError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 sam-text-helper text-sam-danger">
          <span>
            {t("admin_dfb_taxonomy_load_failed")} {adminOperatorErrorMessage(taxonomyError, ko)}
          </span>
          <AdminActionButton variant="ghost" size="sm" onClick={() => setTaxonomyReloadKey((k) => k + 1)}>
            {t("admin_dfb_retry")}
          </AdminActionButton>
        </div>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_category")}</span>
          <select
            className={inputClass}
            value={categoryId}
            disabled={busy || saving}
            onChange={(e) => {
              setCategoryId(e.target.value);
              setTopicId("");
            }}
          >
            <option value="">—</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_topic")}</span>
          <select
            className={inputClass}
            value={topicId}
            disabled={busy || saving || !categoryId}
            onChange={(e) => setTopicId(e.target.value)}
          >
            <option value="">—</option>
            {topicOptions.map((tp) => (
              <option key={tp.id} value={tp.id}>
                {tp.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <AdminGuardedButton
        guardPath="/admin/business"
        showReason
        variant="secondary"
        disabled={busy || saving || taxonomyError != null}
        onClick={() => void save()}
      >
        {t("admin_biz_save_taxonomy")}
      </AdminGuardedButton>
    </div>
  );
}

export function AdminBusinessCcContactEditor({
  store,
  busy,
  onSaved,
}: {
  store: AdminStoreReviewRow;
  busy?: boolean;
  onSaved: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [phone, setPhone] = useState(store.phone ?? "");
  const [email, setEmail] = useState(store.email ?? "");
  const [description, setDescription] = useState(store.description ?? "");
  /** 어드민 감사 5단계 G2 — 카카오 ID·웹사이트 정정 */
  const [kakaoId, setKakaoId] = useState(store.kakao_id ?? "");
  const [websiteUrl, setWebsiteUrl] = useState(store.website_url ?? "");
  const [saving, setSaving] = useState(false);
  const writeGuard = useAdminWriteGuard("/admin/business");

  useEffect(() => {
    setPhone(store.phone ?? "");
    setEmail(store.email ?? "");
    setDescription(store.description ?? "");
    setKakaoId(store.kakao_id ?? "");
    setWebsiteUrl(store.website_url ?? "");
  }, [store.id, store.phone, store.email, store.description, store.kakao_id, store.website_url]);

  const save = async () => {
    if (!writeGuard.allowed) return;
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_biz_save_contact_info"),
      confirmLabel: t("common_save"),
    });
    if (!confirmed.ok) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(store.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_store_contact",
          phone: phone.trim() || null,
          email: email.trim() || null,
          description: description.trim() || null,
          kakao_id: kakaoId.trim() || null,
          website_url: websiteUrl.trim() || null,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        await dibayAlert({ title: adminOperatorErrorMessage(j.error ?? "update_failed", ko) });
        return;
      }
      await dibayAlert({ title: t("admin_biz_saved") });
      onSaved();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 border-t border-sam-border-soft pt-3">
      <p className="sam-text-helper font-medium text-sam-fg">{t("admin_biz_manage_contact")}</p>
      <p className="sam-text-helper text-sam-muted">{t("admin_biz_email_field_note")}</p>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_phone")}</span>
        <input className={inputClass} value={phone} disabled={busy || saving} onChange={(e) => setPhone(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_email")}</span>
        <input className={inputClass} value={email} disabled={busy || saving} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_intro")}</span>
        <textarea
          className={inputClass}
          rows={3}
          value={description}
          disabled={busy || saving}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_s5a_contact_kakao")}</span>
        <input className={inputClass} value={kakaoId} disabled={busy || saving} onChange={(e) => setKakaoId(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_s5a_contact_website")}</span>
        <input
          className={inputClass}
          value={websiteUrl}
          inputMode="url"
          disabled={busy || saving}
          onChange={(e) => setWebsiteUrl(e.target.value)}
        />
      </label>
      <AdminGuardedButton guardPath="/admin/business" showReason variant="secondary" disabled={busy || saving} onClick={() => void save()}>
        {t("admin_biz_save_contact")}
      </AdminGuardedButton>
    </div>
  );
}

/** 갤러리 항목 → 미리보기 주소 (문자열 또는 `{ url }`·`{ src }` — 사장님 저장 모양 그대로). */
function galleryItemUrl(item: unknown): string | null {
  if (typeof item === "string") return item.trim() || null;
  if (item && typeof item === "object") {
    const o = item as { url?: unknown; src?: unknown };
    if (typeof o.url === "string" && o.url.trim()) return o.url.trim();
    if (typeof o.src === "string" && o.src.trim()) return o.src.trim();
  }
  return null;
}

/**
 * 어드민 감사 5단계 G2 — 매장 로고·갤러리 지우기 (`set_store_media`, 사유 필수). 새 사진 올리기는 사장님만.
 * 빠진 파일 정리는 서버가 사장님 저장과 같은 함수로 한다.
 */
export function AdminBusinessCcMediaEditor({
  storeId,
  profileImageUrl,
  galleryImagesJson,
  busy,
  onSaved,
}: {
  storeId: string;
  profileImageUrl: string | null;
  galleryImagesJson: unknown;
  busy?: boolean;
  onSaved: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const writeGuard = useAdminWriteGuard("/admin/business");
  const [saving, setSaving] = useState(false);
  const gallery = Array.isArray(galleryImagesJson) ? (galleryImagesJson as unknown[]) : [];

  const run = async (body: Record<string, unknown>, title: string, confirmLabel: string) => {
    if (!writeGuard.allowed) return;
    const c = await confirmAdminAction({
      level: adminActionLevel("sanction"),
      ko,
      title,
      description: t("admin_s5a_media_remove_desc"),
      confirmLabel,
      destructive: true,
    });
    if (!c.ok) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(storeId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_store_media", ...body, reason: c.reason }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        await dibayAlert({ title: adminOperatorErrorMessage(j.error ?? "update_failed", ko) });
        return;
      }
      await dibayAlert({ title: t("admin_s5a_done") });
      onSaved();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3" data-admin-store-media-editor="1">
      <p className="sam-text-helper text-sam-muted">{t("admin_s5a_media_desc")}</p>
      <div className="space-y-2">
        <p className="sam-text-helper font-medium text-sam-fg">{t("admin_s5a_media_logo")}</p>
        {profileImageUrl ? (
          <div className="flex flex-wrap items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- 사장님이 올린 저장소 이미지 미리보기 */}
            <img src={profileImageUrl} alt="" className="h-16 w-16 rounded-ui-rect border border-sam-border object-cover" />
            <AdminGuardedButton
              guardPath="/admin/business"
              variant="danger"
              size="sm"
              disabled={busy || saving}
              onClick={() =>
                void run({ profile_image_url: null }, t("admin_s5a_media_remove_logo_title"), t("admin_s5a_media_remove_logo"))
              }
            >
              {t("admin_s5a_media_remove_logo")}
            </AdminGuardedButton>
          </div>
        ) : (
          <p className="sam-text-helper text-sam-meta">{t("admin_s5a_media_none")}</p>
        )}
      </div>
      <div className="space-y-2">
        <p className="sam-text-helper font-medium text-sam-fg">{t("admin_s5a_media_gallery")}</p>
        {gallery.length === 0 ? (
          <p className="sam-text-helper text-sam-meta">{t("admin_s5a_media_none")}</p>
        ) : (
          <ul className="flex flex-wrap gap-3">
            {gallery.map((item, idx) => {
              const url = galleryItemUrl(item);
              return (
                <li key={`${idx}-${url ?? ""}`} className="flex flex-col items-start gap-1">
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element -- 사장님이 올린 저장소 이미지 미리보기
                    <img src={url} alt="" className="h-20 w-20 rounded-ui-rect border border-sam-border object-cover" />
                  ) : null}
                  <AdminGuardedButton
                    guardPath="/admin/business"
                    variant="danger"
                    size="sm"
                    disabled={busy || saving}
                    onClick={() =>
                      void run(
                        { gallery_images_json: gallery.filter((_, i) => i !== idx) },
                        t("admin_s5a_media_remove_photo_title"),
                        t("admin_s5a_media_remove_photo")
                      )
                    }
                  >
                    {t("admin_s5a_media_remove_photo")}
                  </AdminGuardedButton>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export function AdminBusinessCcLocationEditor({
  store,
  busy,
  onSaved,
}: {
  store: AdminStoreReviewRow;
  busy?: boolean;
  onSaved: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [region, setRegion] = useState(store.region ?? "");
  const [city, setCity] = useState(store.city ?? "");
  const [address1, setAddress1] = useState(store.address_line1 ?? store.district ?? "");
  const [address2, setAddress2] = useState(store.address_line2 ?? "");
  const [detailAddress, setDetailAddress] = useState(store.detail_address ?? "");
  const [placeId, setPlaceId] = useState(store.place_id ?? "");
  const [formatted, setFormatted] = useState(store.formatted_address ?? "");
  const [lat, setLat] = useState(store.lat != null ? String(store.lat) : "");
  const [lng, setLng] = useState(store.lng != null ? String(store.lng) : "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRegion(store.region ?? "");
    setCity(store.city ?? "");
    setAddress1(store.address_line1 ?? store.district ?? "");
    setAddress2(store.address_line2 ?? "");
    setDetailAddress(store.detail_address ?? "");
    setPlaceId(store.place_id ?? "");
    setFormatted(store.formatted_address ?? "");
    setLat(store.lat != null ? String(store.lat) : "");
    setLng(store.lng != null ? String(store.lng) : "");
  }, [
    store.id,
    store.region,
    store.city,
    store.address_line1,
    store.district,
    store.address_line2,
    store.detail_address,
    store.place_id,
    store.formatted_address,
    store.lat,
    store.lng,
  ]);

  const save = async () => {
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_biz_save_store_location"),
      confirmLabel: t("common_save"),
    });
    if (!confirmed.ok) return;

    const latTrim = lat.trim();
    const lngTrim = lng.trim();
    let latVal: number | null | undefined;
    let lngVal: number | null | undefined;
    if (latTrim === "" && lngTrim === "") {
      latVal = undefined;
      lngVal = undefined;
    } else if (latTrim === "" || lngTrim === "") {
      await dibayAlert({ title: t("admin_biz_location_coords_pair") });
      return;
    } else {
      const la = Number(latTrim);
      const ln = Number(lngTrim);
      if (!Number.isFinite(la) || !Number.isFinite(ln)) {
        await dibayAlert({ title: t("admin_biz_location_coords_invalid") });
        return;
      }
      latVal = la;
      lngVal = ln;
    }

    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        action: "set_store_location",
        region: region.trim() || null,
        city: city.trim() || null,
        address_line1: address1.trim() || null,
        address_line2: address2.trim() || null,
        detail_address: detailAddress.trim() || null,
        place_id: placeId.trim() || null,
        formatted_address: formatted.trim() || null,
      };
      if (latVal !== undefined && lngVal !== undefined) {
        body.lat = latVal;
        body.lng = lngVal;
      }
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(store.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        await dibayAlert({ title: adminOperatorErrorMessage(j.error ?? "update_failed", ko) });
        return;
      }
      await dibayAlert({ title: t("admin_biz_saved") });
      onSaved();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 border-t border-sam-border-soft pt-3">
      <p className="sam-text-helper font-medium text-sam-fg">{t("admin_biz_manage_location")}</p>
      <p className="sam-text-helper text-sam-muted">{t("admin_biz_location_hint")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_region")}</span>
          <input className={inputClass} value={region} disabled={busy || saving} onChange={(e) => setRegion(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_city")}</span>
          <input className={inputClass} value={city} disabled={busy || saving} onChange={(e) => setCity(e.target.value)} />
        </label>
      </div>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_address1")}</span>
        <input className={inputClass} value={address1} disabled={busy || saving} onChange={(e) => setAddress1(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_address2")}</span>
        <input className={inputClass} value={address2} disabled={busy || saving} onChange={(e) => setAddress2(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_detail_address")}</span>
        <input
          className={inputClass}
          value={detailAddress}
          disabled={busy || saving}
          onChange={(e) => setDetailAddress(e.target.value)}
        />
      </label>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_formatted_address")}</span>
        <input className={inputClass} value={formatted} disabled={busy || saving} onChange={(e) => setFormatted(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_place_id")}</span>
        <input className={inputClass} value={placeId} disabled={busy || saving} onChange={(e) => setPlaceId(e.target.value)} />
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_lat")}</span>
          <input className={inputClass} value={lat} disabled={busy || saving} onChange={(e) => setLat(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_lng")}</span>
          <input className={inputClass} value={lng} disabled={busy || saving} onChange={(e) => setLng(e.target.value)} />
        </label>
      </div>
      <AdminGuardedButton guardPath="/admin/business" showReason variant="secondary" disabled={busy || saving} onClick={() => void save()}>
        {t("admin_biz_save_location")}
      </AdminGuardedButton>
    </div>
  );
}

export function AdminBusinessCcFeeOverrideEditor({
  storeId,
  fee,
  onSaved,
}: {
  storeId: string;
  fee: BusinessCcFeeSnapshot;
  onSaved: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [percent, setPercent] = useState(
    String(fee.storeOverrideFeePercent ?? fee.feePercent ?? 10)
  );
  const [busy, setBusy] = useState(false);
  // 재감사 v2 §1-5: 수수료 개별 설정 저장·해제 API = 최고관리자 전용(store-fee-policies) — 화면 판정도 같은 표 줄로 막고 이유를 보인다
  const feeWriteGuard = useAdminWriteGuard("/admin/store-fee-policies");

  useEffect(() => {
    setPercent(String(fee.storeOverrideFeePercent ?? fee.feePercent ?? 10));
  }, [storeId, fee.storeOverrideFeePercent, fee.feePercent]);

  /** 409 stale_policy(다른 관리자가 먼저 수정) → 안내 + 최신 수수료 다시 불러오기. */
  const reportPatchFailure = async (code: string | undefined) => {
    const c = code ?? "update_failed";
    if (isAdminConflictErrorCode(c) || c === "expected_updated_at_required") {
      onSaved();
      await dibayAlert({ title: adminConflictReloadedMessage(c, ko) });
      return;
    }
    await dibayAlert({ title: adminOperatorErrorMessage(c, ko) });
  };

  const saveOverride = async () => {
    if (!feeWriteGuard.allowed) return;
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_biz_save_store_fee_override"),
      confirmLabel: t("common_save"),
    });
    if (!confirmed.ok) return;
    const feePercent = Number(percent);
    if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 100) {
      await dibayAlert({ title: t("admin_biz_fee_percent_invalid") });
      return;
    }
    setBusy(true);
    try {
      if (fee.storeOverridePolicyId) {
        const res = await fetch(
          `/api/admin/store-fee-policies/${encodeURIComponent(fee.storeOverridePolicyId)}`,
          {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fee_percent: feePercent,
              is_active: true,
              starts_at: null,
              ends_at: null,
              expected_updated_at: fee.storeOverrideUpdatedAt,
            }),
          }
        );
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !j.ok) {
          await reportPatchFailure(j.error);
          return;
        }
      } else {
        const res = await fetch("/api/admin/store-fee-policies", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            // T-9: 개별 수수료 이름 = 카탈로그 문구 (영어 고정 「Store override …」 대신)
            policy_name: t("admin_dfb_store_override_policy_name", { id: storeId.slice(0, 8) }),
            store_id: storeId,
            fee_percent: feePercent,
            fixed_fee: 0,
            delivery_fee_mode: "none",
            delivery_fee_percent: 0,
            is_active: true,
            priority: 10,
          }),
        });
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !j.ok) {
          await dibayAlert({ title: adminOperatorErrorMessage(j.error ?? "update_failed", ko) });
          return;
        }
      }
      await dibayAlert({ title: t("admin_biz_saved") });
      onSaved();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setBusy(false);
    }
  };

  const clearOverride = async () => {
    if (!fee.storeOverridePolicyId) return;
    if (!feeWriteGuard.allowed) return;
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("disable"),
      ko,
      title: t("admin_biz_remove_store_fee_override"),
      confirmLabel: t("admin_biz_remove"),
      destructive: true,
    });
    if (!confirmed.ok) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/admin/store-fee-policies/${encodeURIComponent(fee.storeOverridePolicyId)}`,
        {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ is_active: false, expected_updated_at: fee.storeOverrideUpdatedAt }),
        }
      );
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        await reportPatchFailure(j.error);
        return;
      }
      await dibayAlert({ title: t("admin_biz_saved") });
      onSaved();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 space-y-2 border-t border-sam-border-soft pt-3">
      <p className="sam-text-helper font-medium text-sam-fg">{t("admin_biz_manage_fee_override")}</p>
      {feeWriteGuard.buttonProps["data-admin-permission-denied"] && feeWriteGuard.reason ? (
        <p className="sam-text-helper text-sam-muted" data-admin-fee-override-denied="1">
          {feeWriteGuard.reason}
        </p>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_fee_percent")}</span>
          <input
            className={`${inputClass} w-28`}
            value={percent}
            disabled={busy || feeWriteGuard.buttonProps.disabled}
            onChange={(e) => setPercent(e.target.value)}
          />
        </label>
        <AdminGuardedButton
          guardPath="/admin/store-fee-policies"
          variant="secondary"
          disabled={busy}
          onClick={() => void saveOverride()}
        >
          {fee.storeOverridePolicyId
            ? t("admin_biz_fee_update_override")
            : t("admin_biz_fee_create_override")}
        </AdminGuardedButton>
        {fee.storeOverridePolicyId ? (
          <AdminGuardedButton
            guardPath="/admin/store-fee-policies"
            variant="secondary"
            disabled={busy}
            onClick={() => void clearOverride()}
          >
            {t("admin_biz_fee_clear_override")}
          </AdminGuardedButton>
        ) : null}
      </div>
    </div>
  );
}

export function AdminBusinessCcDeliveryOverrideEditor({
  storeId,
  currentMode,
  currentDeliveryRadiusKm,
  currentEffectiveMaxKm,
  onSaved,
}: {
  storeId: string;
  currentMode: string | null;
  /** Configured stores.delivery_radius_km (null = unconfigured → effective 10). */
  currentDeliveryRadiusKm: number | null;
  currentEffectiveMaxKm: number | null;
  onSaved: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [mode, setMode] = useState<DeliveryStoreDistanceMode>(
    (currentMode as DeliveryStoreDistanceMode) || "inherit"
  );
  const [maxKm, setMaxKm] = useState(
    currentEffectiveMaxKm != null ? String(currentEffectiveMaxKm) : "10"
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {
    setMode((currentMode as DeliveryStoreDistanceMode) || "inherit");
    setMaxKm(currentEffectiveMaxKm != null ? String(currentEffectiveMaxKm) : "10");
  }, [storeId, currentMode, currentDeliveryRadiusKm, currentEffectiveMaxKm]);

  const save = async () => {
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_biz_save_delivery_radius_and_distance_policy"),
      confirmLabel: t("common_save"),
    });
    if (!confirmed.ok) return;
    setBusy(true);
    setResult(null);
    try {
      const parsedKm = Number(maxKm);
      if (!Number.isFinite(parsedKm) || parsedKm <= 0) {
        await dibayAlert({ title: t("admin_biz_delivery_km_invalid") });
        return;
      }

      // DEF-58 — 단일 API: 반경 + 이 매장 거리 정책 모드. 서버가 전역 JSON 에 이 매장만 병합하고,
      // 화면이 불러온 모드와 서버 현재 모드가 다르면 409 → 재조회 안내 (덮어쓰기 금지).
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(storeId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_store_delivery_distance",
          delivery_radius_km: Math.round(parsedKm * 10) / 10,
          distance_mode: mode,
          expected_distance_mode: currentMode || "inherit",
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || j.ok === false) {
        const code = j.error ?? "update_failed";
        await dibayAlert({ title: adminOperatorErrorMessage(code, ko) });
        if (code === "status_changed") onSaved();
        return;
      }
      setResult(t("admin_biz_delivery_radius_and_distance_policy_saved"));
      onSaved();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 space-y-2 border-t border-sam-border-soft pt-3">
      <p className="sam-text-helper font-medium text-sam-fg">{t("business_store_delivery_radius_label")}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_label_store_override")}</span>
          <select
            className={inputClass}
            value={mode}
            disabled={busy}
            onChange={(e) => setMode(e.target.value as DeliveryStoreDistanceMode)}
          >
            <option value="inherit">{t("admin_biz_follow_global_policy")}</option>
            <option value="enabled">{t("admin_biz_allowed")}</option>
            <option value="disabled">{t("admin_biz_blocked")}</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("business_store_delivery_radius_label")}</span>
          <input
            className={`${inputClass} w-28`}
            value={maxKm}
            disabled={busy}
            onChange={(e) => setMaxKm(e.target.value)}
            inputMode="decimal"
          />
        </label>
        <AdminGuardedButton guardPath="/admin/business" showReason variant="secondary" disabled={busy} onClick={() => void save()}>
          {t("admin_biz_save_delivery_override")}
        </AdminGuardedButton>
      </div>
      {result ? (
        <p role="status" className="rounded-ui-rect border border-sam-success bg-sam-success-soft px-3 py-2 text-[13px] text-sam-success">
          {result}
        </p>
      ) : null}
      <p className="sam-text-helper text-sam-muted">{t("business_store_delivery_radius_help")}</p>
      <AdminDeliveryServiceAreaEditor
        storeId={storeId}
        referenceRadiusKmDisplay={String(
          resolveEffectiveStoreDeliveryRadiusKm(
            currentDeliveryRadiusKm != null ? currentDeliveryRadiusKm : currentEffectiveMaxKm
          )
        )}
        onSaved={onSaved}
      />
    </div>
  );
}

/** Same stores row flags as Owner — set_delivery_flags (is_open / delivery / pickup). */
export function AdminBusinessCcOpsFlagsEditor({
  storeId,
  deliveryAvailable,
  pickupAvailable,
  isOpen,
  busy,
  onSaved,
}: {
  storeId: string;
  deliveryAvailable: boolean | null;
  pickupAvailable: boolean | null;
  isOpen: boolean | null;
  busy?: boolean;
  onSaved: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [deliveryOn, setDeliveryOn] = useState(deliveryAvailable !== false);
  const [pickupOn, setPickupOn] = useState(pickupAvailable !== false);
  const [openOn, setOpenOn] = useState(isOpen !== false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDeliveryOn(deliveryAvailable !== false);
    setPickupOn(pickupAvailable !== false);
    setOpenOn(isOpen !== false);
  }, [storeId, deliveryAvailable, pickupAvailable, isOpen]);

  const save = async () => {
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_biz_save_open_delivery_and_pickup_settings"),
      confirmLabel: t("common_save"),
    });
    if (!confirmed.ok) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(storeId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_delivery_flags",
          delivery_available: deliveryOn,
          pickup_available: pickupOn,
          is_open: openOn,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        await dibayAlert({ title: adminOperatorErrorMessage(j.error ?? "update_failed", ko) });
        return;
      }
      await dibayAlert({ title: t("admin_biz_saved") });
      onSaved();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 space-y-2 border-t border-sam-border-soft pt-3">
      <p className="sam-text-helper font-medium text-sam-fg">{t("admin_biz_manage_ops_flags")}</p>
      <p className="sam-text-helper text-sam-muted">{t("admin_biz_ops_flags_hint")}</p>
      <label className="flex items-center gap-2 sam-text-body">
        <input
          type="checkbox"
          checked={openOn}
          disabled={busy || saving}
          onChange={(e) => setOpenOn(e.target.checked)}
        />
        {t("admin_biz_label_is_open")}
      </label>
      <label className="flex items-center gap-2 sam-text-body">
        <input
          type="checkbox"
          checked={deliveryOn}
          disabled={busy || saving}
          onChange={(e) => setDeliveryOn(e.target.checked)}
        />
        {t("admin_biz_label_delivery_flag")}
      </label>
      <label className="flex items-center gap-2 sam-text-body">
        <input
          type="checkbox"
          checked={pickupOn}
          disabled={busy || saving}
          onChange={(e) => setPickupOn(e.target.checked)}
        />
        {t("admin_biz_label_pickup_flag")}
      </label>
      <AdminGuardedButton
        guardPath="/admin/business"
        showReason
        variant="secondary"
        disabled={busy || saving}
        onClick={() => void save()}
      >
        {t("admin_biz_save_ops_flags")}
      </AdminGuardedButton>
    </div>
  );
}

/**
 * DEF-18 — 영업시간 편집 (Admin). 기존 PATCH `set_business_hours` 만 사용.
 * 직렬화는 사장님 폼과 같은 `applyAutoBusinessHoursToRecord` — 다른 business_hours_json 키는 보존한다.
 */
export function AdminBusinessCcBusinessHoursEditor({
  storeId,
  businessHoursJson,
  busy,
  onSaved,
}: {
  storeId: string;
  businessHoursJson: unknown;
  busy?: boolean;
  onSaved: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const initial = useMemo(() => {
    const auto = readAutoHoursFormFields(businessHoursJson);
    const br = readBreakHoursFormFields(businessHoursJson);
    return {
      enabled: readAutoBusinessHoursEnabled(businessHoursJson),
      tz: auto.autoHoursTz,
      open: auto.autoHoursOpen,
      close: auto.autoHoursClose,
      breakOn: Boolean(br.breakHoursStart && br.breakHoursEnd),
      breakStart: br.breakHoursStart || "14:00",
      breakEnd: br.breakHoursEnd || "15:00",
    };
  }, [businessHoursJson]);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [tz, setTz] = useState(initial.tz);
  const [open, setOpen] = useState(initial.open);
  const [close, setClose] = useState(initial.close);
  const [breakOn, setBreakOn] = useState(initial.breakOn);
  const [breakStart, setBreakStart] = useState(initial.breakStart);
  const [breakEnd, setBreakEnd] = useState(initial.breakEnd);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setEnabled(initial.enabled);
    setTz(initial.tz);
    setOpen(initial.open);
    setClose(initial.close);
    setBreakOn(initial.breakOn);
    setBreakStart(initial.breakStart);
    setBreakEnd(initial.breakEnd);
  }, [storeId, initial]);

  const save = async () => {
    setResult(null);
    const o = normalizeHHMM(open.trim());
    const c = normalizeHHMM(close.trim());
    if (!o || !c || o === c) {
      setResult({
        ok: false,
        text: t("admin_biz_enter_different_open_and_close_times"),
      });
      return;
    }
    const bs = normalizeHHMM(breakStart.trim());
    const be = normalizeHHMM(breakEnd.trim());
    if (breakOn && (!bs || !be || bs === be)) {
      setResult({
        ok: false,
        text: t("admin_biz_check_the_break_start_and_end"),
      });
      return;
    }
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_biz_save_business_hours"),
      description: t("admin_biz_customers_see_the_new_hours_and"),
      confirmLabel: t("common_save"),
    });
    if (!confirmed.ok) return;
    const next = coerceBusinessHoursRecord(businessHoursJson);
    delete next.break_hours;
    delete next.break_time;
    if (breakOn && bs && be) {
      next.break_hours = { start: bs, end: be };
      next.break_time = `${bs}–${be}`;
    }
    applyAutoBusinessHoursToRecord(next, {
      autoBusinessHoursEnabled: enabled,
      autoHoursTz: tz,
      autoHoursOpen: o,
      autoHoursClose: c,
    });
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(storeId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_business_hours", business_hours_json: next }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        setResult({ ok: false, text: adminOperatorErrorMessage(j.error ?? "update_failed", ko) });
        return;
      }
      setResult({ ok: true, text: t("admin_biz_business_hours_saved") });
      onSaved();
    } catch {
      setResult({ ok: false, text: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setSaving(false);
    }
  };

  const disabled = Boolean(busy || saving);
  return (
    <div className="space-y-3" data-admin-business-hours-editor="1">
      <p className="sam-text-helper text-sam-muted">
        {t("admin_biz_with_automatic_hours_on_orders_are")}
      </p>
      <label className="flex items-center gap-2 sam-text-body">
        <input type="checkbox" checked={enabled} disabled={disabled} onChange={(e) => setEnabled(e.target.checked)} />
        {t("admin_biz_use_automatic_hours")}
      </label>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_time_zone")}</span>
          <select className={inputClass} value={tz} disabled={disabled} onChange={(e) => setTz(e.target.value)}>
            {STORE_AUTO_TIMEZONE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_opens")}</span>
          <input type="time" className={inputClass} value={open} disabled={disabled} onChange={(e) => setOpen(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="sam-text-helper text-sam-muted">{t("admin_biz_closes")}</span>
          <input type="time" className={inputClass} value={close} disabled={disabled} onChange={(e) => setClose(e.target.value)} />
        </label>
      </div>
      <label className="flex items-center gap-2 sam-text-body">
        <input type="checkbox" checked={breakOn} disabled={disabled} onChange={(e) => setBreakOn(e.target.checked)} />
        {t("admin_biz_use_break_time")}
      </label>
      {breakOn ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="sam-text-helper text-sam-muted">{t("admin_biz_break_starts")}</span>
            <input type="time" className={inputClass} value={breakStart} disabled={disabled} onChange={(e) => setBreakStart(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="sam-text-helper text-sam-muted">{t("admin_biz_break_ends")}</span>
            <input type="time" className={inputClass} value={breakEnd} disabled={disabled} onChange={(e) => setBreakEnd(e.target.value)} />
          </label>
        </div>
      ) : null}
      {result ? (
        <p
          role={result.ok ? "status" : "alert"}
          className={`rounded-ui-rect border px-3 py-2 text-[13px] ${
            result.ok ? "border-sam-success bg-sam-success-soft text-sam-success" : "border-sam-danger bg-sam-danger-soft text-sam-danger"
          }`}
        >
          {result.text}
        </p>
      ) : null}
      <AdminGuardedButton guardPath="/admin/business" showReason variant="secondary" disabled={disabled} onClick={() => void save()}>
        {saving ? t("common_saving") : t("common_save")}
      </AdminGuardedButton>
    </div>
  );
}
