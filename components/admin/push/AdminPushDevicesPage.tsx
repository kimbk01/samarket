"use client";

import { AdminListItemButton } from "@/components/admin/ui/AdminListItemButton";

/**
 * 알림 › 푸시 기기 (알림 1단계 · 감사 3-1~3-3 · 시안 ⑥).
 * 회원 찾기 = 머리줄 회원 검색과 같은 API(`/api/admin/users?search=` — 닉네임·ID·휴대폰 번호) 재사용, 새 검색 API 없음.
 * 고른 회원 id 는 주소 `?q=` 에 남는다(새로고침 유지) — 화면에는 닉네임·ID 만 보인다.
 * 기기·최근 푸시는 기존 `/api/admin/push/devices`, 시험 푸시는 기존 `/api/admin/push/test`.
 */
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { getCurrentUser, getCurrentUserIdForDb } from "@/lib/auth/get-current-user";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminStatusLabel } from "@/components/admin/ui/AdminStatusLabel";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { pushDeliveryEventLabel } from "@/lib/admin/push/push-delivery-event-label";
import { NOTIFICATIONS_PUSH_DELIVERY_STATUS_NS } from "@/lib/admin/status-labels/notifications-status-labels";
import { pushDeliveryReason, type PushDeliveryReasonCode } from "@/lib/admin/push/push-delivery-reason";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";

type DeviceRow = {
  id: string;
  platform: string;
  device_id: string;
  push_provider: string;
  is_active: boolean;
  last_seen_at: string | null;
  app_version: string | null;
};

type DeliveryRow = {
  id: string;
  event_type: string | null;
  status: string;
  provider_response: Record<string, unknown> | null;
  created_at: string;
};

type MemberHit = { id: string; nickname: string; handle: string | null };

const SEARCH_LIMIT = 10;

const REASON_KEYS: Record<Exclude<PushDeliveryReasonCode, "none">, MessageKey> = {
  expired: "admin_notif_snd_push_reason_expired",
  invalid: "admin_notif_snd_push_reason_invalid",
  temporary: "admin_notif_snd_push_reason_temporary",
  no_device: "admin_notif_snd_push_reason_no_device",
  member_off: "admin_notif_snd_push_reason_member_off",
  call_route: "admin_notif_snd_push_reason_call_route",
  server_config: "admin_notif_snd_push_reason_server_config",
  other: "admin_notif_snd_push_reason_other",
};

/** 머리줄 회원 검색(`AdminHeaderQuickSearch`)과 같은 API·같은 응답 모양. */
async function searchMembers(q: string): Promise<MemberHit[] | null> {
  const qs = new URLSearchParams({ search: q, page: "1", pageSize: String(SEARCH_LIMIT) });
  const res = await fetch(`/api/admin/users?${qs.toString()}`, { credentials: "include", cache: "no-store" });
  const json = (await res.json().catch(() => null)) as {
    users?: Array<{ id?: string; nickname?: string; dibay_id?: string | null; username?: string | null }>;
  } | null;
  if (!res.ok || !json || !Array.isArray(json.users)) return null;
  return json.users.slice(0, SEARCH_LIMIT).map((u) => ({
    id: String(u.id ?? ""),
    nickname: String(u.nickname ?? "").trim() || "—",
    handle: (u.dibay_id ?? u.username ?? "").trim() || null,
  }));
}

function memberLabel(m: MemberHit): string {
  return m.handle ? `${m.nickname} · ${m.handle}` : m.nickname;
}

/** `useSearchParams` 사용 — Suspense 경계 안에서 그린다. */
export function AdminPushDevicesPage() {
  return (
    <Suspense fallback={null}>
      <AdminPushDevicesPageInner />
    </Suspense>
  );
}

function AdminPushDevicesPageInner() {
  const { t, language } = useI18n();
  const toast = useAdminToast();
  const ko = language !== "en";
  const lq = useAdminListQuery();
  const userId = lq.query.q.trim();
  /**
   * 어드민 감사 2단계 PM16 (2026-12-03) — 다른 회원에게 보내는 시험 푸시 = 「알림 보내기」와 같은 manage 권한(API push/test 와 같은 판정).
   * 본인에게 보내는 시험은 누구나. 권한이 없으면 버튼을 끄고 이유를 보인다(예전엔 눌러야 403).
   */
  const sendToOthers = useAdminRouteAction("/admin/notifications");
  const [myId, setMyId] = useState<string>(() => getCurrentUser()?.id?.trim() ?? "");
  useEffect(() => {
    if (myId) return;
    void getCurrentUserIdForDb().then((id) => setMyId(id?.trim() ?? ""));
  }, [myId]);
  const isSelfTarget = Boolean(userId) && userId === myId;
  const testAllowed = isSelfTarget || sendToOthers.allowed;
  const [searchText, setSearchText] = useState("");
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<MemberHit[] | null>(null);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<MemberHit | null>(null);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [testBusy, setTestBusy] = useState(false);
  const [err, setErr] = useState<{ code: string; httpStatus?: number } | null>(null);

  const pick = useCallback(
    (m: MemberHit) => {
      setSelected(m);
      setHits(null);
      setSearchErr(null);
      if (m.id !== userId) {
        setDevices([]);
        setDeliveries([]);
        setLoadedFor(null);
      }
      lq.patch({ q: m.id });
    },
    [lq, userId]
  );

  const onSearch = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const q = searchText.trim();
      if (!q) return;
      setSearching(true);
      setSearchErr(null);
      try {
        const found = await searchMembers(q);
        if (found === null) {
          setHits(null);
          setSearchErr(t("admin_notif_snd_push_search_failed"));
        } else if (found.length === 1) {
          pick(found[0]);
        } else {
          setHits(found);
        }
      } catch {
        setSearchErr(t("admin_notif_snd_push_search_failed"));
      } finally {
        setSearching(false);
      }
    },
    [pick, searchText, t]
  );

  const pickMe = useCallback(async () => {
    const cached = getCurrentUser();
    const id = cached?.id?.trim() || (await getCurrentUserIdForDb())?.trim() || "";
    if (!id) {
      setSearchErr(t("admin_notif_snd_push_me_missing"));
      return;
    }
    pick({ id, nickname: cached?.nickname?.trim() || t("admin_notif_snd_push_me"), handle: null });
  }, [pick, t]);

  const refreshKey = lq.refreshKey;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/admin/push/devices?userId=${encodeURIComponent(userId)}`, {
          credentials: "include",
        });
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          devices?: DeviceRow[];
          deliveries?: DeliveryRow[];
          member?: MemberHit | null;
        };
        if (cancelled) return;
        if (!res.ok || !j?.ok) {
          // 직전 정상 목록은 지우지 않는다 (§8-5).
          setErr({ code: j.error || "load_failed", httpStatus: res.status });
          return;
        }
        setErr(null);
        setDevices(j.devices ?? []);
        setDeliveries(j.deliveries ?? []);
        // 새로고침·링크·뒤로가기로 주소의 회원이 바뀌어도 이름은 응답 기준 — 보이는 회원 = 시험 푸시 대상.
        setSelected(j.member ?? { id: userId, nickname: "—", handle: null });
        setLoadedFor(userId);
      } catch {
        if (!cancelled) setErr({ code: "network_error" });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey]);

  const sendTest = useCallback(async () => {
    if (!userId) return;
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_notif_snd_push_test"),
      description: t("admin_notif_snd_push_test_confirm"),
      confirmLabel: t("admin_notif_snd_push_test"),
    });
    if (!confirmed.ok) return;
    setTestBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/push/test", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.ok) {
        if (res.status === 403) toast.error(t("admin_notif_snd_push_test_forbidden"));
        else if (j?.error === "no_deliveries_recorded") toast.error(t("admin_notif_snd_push_test_no_record"));
        else toast.error(t("admin_notif_snd_push_test_failed"));
        if (Array.isArray(j?.deliveries) && j.deliveries.length > 0) setDeliveries(j.deliveries);
        return;
      }
      toast.success(t("admin_notif_snd_push_test_sent"));
      // 시험 결과를 보여 준 뒤 같은 조건으로 최근 푸시를 다시 읽는다.
      lq.refresh();
    } catch {
      toast.error(t("admin_notif_snd_push_test_failed"));
    } finally {
      setTestBusy(false);
    }
  }, [ko, lq, t, toast, userId]);

  const platformLabel = (p: string): string => {
    const v = p.trim().toLowerCase();
    if (v === "android") return "Android";
    if (v === "ios") return "iPhone";
    if (v === "web") return t("admin_notif_snd_push_platform_web");
    return p || "—";
  };

  const waitingFirstLoad = loading && loadedFor !== userId;
  /** 이 회원을 아직 한 번도 못 읽고 오류만 났다 — 「없음」을 그리지 않는다(오류 카드만). */
  const failedFirstLoad = Boolean(err) && !loading && Boolean(userId) && loadedFor !== userId;
  const thCls = "py-2 pr-3 text-[12px] font-bold";

  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_menu_push_devices" description={t("admin_notif_snd_push_desc")} />
      <AdminCard>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => void onSearch(e)} role="search">
          <label className="flex min-w-[16rem] flex-1 flex-col gap-1 text-[12px] font-semibold text-sam-muted sm:max-w-[26rem]">
            {t("admin_notif_snd_push_member")}
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={t("admin_notif_snd_push_search_ph")}
              className="h-10 rounded-ui-rect border border-sam-border bg-sam-surface px-3 text-[14px] font-normal text-sam-fg"
            />
          </label>
          <AdminActionButton type="submit" variant="secondary" disabled={searching || !searchText.trim()}>
            {t("admin_notif_snd_push_search")}
          </AdminActionButton>
          <AdminActionButton variant="secondary" onClick={() => void pickMe()}>
            {t("admin_notif_snd_push_me")}
          </AdminActionButton>
        </form>
        {searchErr ? (
          <p role="alert" className="mt-2 text-[13px] text-sam-danger">
            {searchErr}
          </p>
        ) : null}
        {hits ? (
          <div className="mt-3">
            {hits.length === 0 ? (
              <p className="text-[13px] text-sam-muted">{t("admin_notif_snd_push_no_match")}</p>
            ) : (
              <ul className="divide-y divide-sam-border-soft rounded-ui-rect border border-sam-border" data-testid="push-member-hits">
                {hits.map((m) => (
                  <li key={m.id}>
                    <AdminListItemButton className="text-[13px]" onClick={() => pick(m)}>
                      {memberLabel(m)}
                    </AdminListItemButton>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        {selected && userId && selected.id === userId ? (
          <p className="mt-3 text-[13px] text-sam-fg" data-testid="push-selected-member">
            <span className="text-sam-muted">{t("admin_notif_snd_push_selected")}: </span>
            <span className="font-semibold">{memberLabel(selected)}</span>
          </p>
        ) : null}
        <div className="mt-3 empty:hidden">
          {err ? <AdminErrorState ko={ko} code={err.code} httpStatus={err.httpStatus} onRetry={lq.refresh} /> : null}
        </div>
      </AdminCard>

      <AdminCard titleKey="admin_notif_snd_push_devices_title">
        <div className="flex flex-wrap items-center gap-2">
          <AdminActionButton
            variant="secondary"
            size="sm"
            disabled={testBusy || !userId || loadedFor !== userId || !testAllowed}
            onClick={() => void sendTest()}
          >
            {t("admin_notif_snd_push_test")}
          </AdminActionButton>
          {!testAllowed && userId && sendToOthers.reason ? (
            <p className="text-[13px] text-sam-muted" data-admin-action-denied="1">
              {sendToOthers.reason}
            </p>
          ) : null}
        </div>
        <AdminManagementTableViewport frame="none" className="mt-2">
          <table className="w-full min-w-[560px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-sam-border text-sam-muted">
                <th className={thCls}>{t("admin_notif_snd_push_col_device")}</th>
                <th className={thCls}>{t("admin_notif_snd_push_col_version")}</th>
                <th className={thCls}>{t("admin_notif_snd_push_col_receive")}</th>
                <th className={thCls}>{t("admin_notif_snd_push_col_last_seen")}</th>
              </tr>
            </thead>
            <tbody>
              {devices.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-4">
                    {waitingFirstLoad ? (
                      <AdminLoadingState ko={ko} />
                    ) : failedFirstLoad ? null : (
                      <AdminEmptyState
                        ko={ko}
                        message={userId ? t("admin_notif_snd_push_devices_empty") : t("admin_notif_snd_push_devices_empty_pick")}
                      />
                    )}
                  </td>
                </tr>
              ) : (
                devices.map((d) => (
                  <tr key={d.id} className="border-b border-sam-border-soft">
                    <td className="py-2 pr-3">{platformLabel(d.platform)}</td>
                    <td className="py-2 pr-3">{d.app_version ?? "—"}</td>
                    <td className="py-2 pr-3">
                      {d.is_active ? t("admin_notif_snd_push_receive_on") : t("admin_notif_snd_push_receive_off")}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{formatAdminManilaDateTime(d.last_seen_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      </AdminCard>

      <AdminCard titleKey="admin_notif_snd_push_recent_title">
        <AdminManagementTableViewport frame="none">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-sam-border text-sam-muted">
                <th className={thCls}>{t("admin_notif_snd_push_col_notif")}</th>
                <th className={thCls}>{t("admin_notif_snd_push_col_result")}</th>
                <th className={thCls}>{t("admin_notif_snd_push_col_time")}</th>
                <th className={thCls}>{t("admin_notif_snd_push_col_reason")}</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-4">
                    {waitingFirstLoad ? (
                      <AdminLoadingState ko={ko} />
                    ) : failedFirstLoad ? null : (
                      <AdminEmptyState
                        ko={ko}
                        message={userId ? t("admin_notif_snd_push_recent_empty") : t("admin_notif_snd_push_recent_empty_pick")}
                      />
                    )}
                  </td>
                </tr>
              ) : (
                deliveries.map((d) => {
                  const reason = pushDeliveryReason(d.status, d.provider_response);
                  const eventLabel = pushDeliveryEventLabel(d.event_type);
                  return (
                    <tr key={d.id} className="border-b border-sam-border-soft">
                      <td className="py-2 pr-3" data-testid="push-delivery-event">
                        {eventLabel.known ? (
                          "item" in eventLabel ? (
                            ko ? eventLabel.item.ko : eventLabel.item.en
                          ) : (
                            t(eventLabel.key)
                          )
                        ) : (
                          <>
                            {t(eventLabel.key)}
                            {eventLabel.raw ? (
                              <span className="ml-1 font-mono text-[12px] text-sam-muted">{eventLabel.raw}</span>
                            ) : null}
                          </>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <AdminStatusLabel namespace={NOTIFICATIONS_PUSH_DELIVERY_STATUS_NS} code={d.status} ko={ko} />
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{formatAdminManilaDateTime(d.created_at)}</td>
                      <td className="py-2" data-testid="push-delivery-reason">
                        {reason.code === "none" ? (
                          "—"
                        ) : (
                          <>
                            {t(REASON_KEYS[reason.code])}
                            {reason.code === "other" && reason.raw ? (
                              <span className="ml-1.5 font-mono text-[12px] text-sam-muted">{reason.raw}</span>
                            ) : null}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      </AdminCard>
    </div>
  );
}
