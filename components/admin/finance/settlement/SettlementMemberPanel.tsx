"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { resolveAdminApiErrorMessage } from "@/lib/admin/admin-api-error-i18n";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { ADMIN_MONEY_ACTION_ROUTE } from "@/lib/admin/access/admin-money-action-list";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminDetailDrawer } from "@/components/admin/ui/AdminDetailDrawer";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  SETTLEMENT_LEDGER_PAGE_SIZE,
  SETTLEMENT_LIST_PAGE_SIZE,
  formatSettlementInt,
  formatSettlementPhp,
  memberCategoryValue,
  memberPointColumns,
  parseSettlementIncludeTest,
  settlementBucketLabel,
  settlementBucketRange,
  settlementQuery,
  shiftDay,
  num,
  type MemberLedgerAgg,
  type MemberLedgerPage,
  type MemberListPage,
  type MemberPointCategory,
  type MemberPointLinesPage,
  type SettlementUnit,
} from "@/lib/finance/settlement/settlement-contract";
import {
  FlagBadge,
  SettlementEmptyRow,
  useSettlementSource,
  SettlementCard,
  SettlementPager,
  SettlementTableBox,
  SettlementTiles,
  SideBadge,
  SIDE_TH_CLASS,
  TD,
  TD_LEFT,
  TH,
  TR_TOTAL,
  UnitChips,
  negClass,
  periodText,
  rowGoProps,
  unitLabelKey,
  useSettlementFetch,
  useWeekdayNames,
} from "@/components/admin/finance/settlement/SettlementShared";

const CAT_KEYS: Record<MemberPointCategory, MessageKey> = {
  charge: "admin_fin_settle_cat_charge",
  admin: "admin_fin_settle_cat_admin",
  reward: "admin_fin_settle_cat_reward",
  reclaim: "admin_fin_settle_cat_reclaim",
  ad: "admin_fin_settle_cat_ad",
  promotion: "admin_fin_settle_cat_promotion",
  gift: "admin_fin_settle_cat_gift",
  other: "admin_fin_settle_cat_other",
  test: "admin_fin_settle_cat_test",
};

const memberColCount = (includeTest: boolean) => 2 + memberPointColumns(includeTest).length + 2;

function MemberHead({ first, includeTest }: { first: string; includeTest: boolean }) {
  const { t } = useI18n();
  return (
    <thead>
      <tr className={SIDE_TH_CLASS.member}>
        <th className={TH}>{first}</th>
        <th className={TH}>{t("admin_fin_settle_charge_php")}</th>
        {memberPointColumns(includeTest).map((c) => (
          <th key={c} className={TH}>
            {t(CAT_KEYS[c])}
          </th>
        ))}
        <th className={TH}>{t("admin_fin_settle_net_p")}</th>
        <th className={TH}>{t("admin_fin_settle_members_col")}</th>
      </tr>
    </thead>
  );
}

function MemberCells({ r, members, includeTest }: { r: Partial<MemberLedgerAgg>; members?: number | null; includeTest: boolean }) {
  const net = num(r.net);
  return (
    <>
      <td className={TD}>{formatSettlementPhp(r.charge_php)}</td>
      {memberPointColumns(includeTest).map((c) => {
        const v = memberCategoryValue(r, c);
        return (
          <td key={c} className={`${TD} ${negClass(v)}`}>
            {formatSettlementInt(v, { signed: true })}
          </td>
        );
      })}
      <td className={`${TD} font-bold ${negClass(net)}`}>{formatSettlementInt(net, { signed: true })}</td>
      <td className={TD}>{members == null ? "—" : formatSettlementInt(members)}</td>
    </>
  );
}

/** 정산서 기간 — userId 가 있으면 그 회원만 */
type StatementRange = { from: string; to: string; userId?: string | null };

/** 회원 장부 — 일·주·월 줄, 맨 위 기간 합계 고정, 31줄 쪽 넘김. 줄 → 그 기간 회원 정산서 */
export function MemberLedgerTable({
  from,
  to,
  unit,
  userId,
  includeTest,
  onOpenStatement,
}: {
  from: string | null;
  to: string | null;
  unit: SettlementUnit;
  userId: string | null;
  includeTest: boolean;
  onOpenStatement: (range: { from: string; to: string }) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const weekdays = useWeekdayNames();
  const srcArchive = useSettlementSource().archive;
  const key = `${from}|${to}|${unit}|${userId}|${includeTest}|${srcArchive}`;
  const [offset, setOffset] = useState(0);
  const [prevKey, setPrevKey] = useState(key);
  if (key !== prevKey) {
    setPrevKey(key);
    setOffset(0);
  }
  const query = settlementQuery({
    view: "member_ledger",
    from,
    to,
    unit,
    user_id: userId,
    test: includeTest,
    limit: SETTLEMENT_LEDGER_PAGE_SIZE,
    offset,
  });
  const { data, error, status, loading, reload } = useSettlementFetch<MemberLedgerPage>(query);

  if (error) return <AdminErrorState ko={ko} code={error} httpStatus={status} onRetry={() => void reload()} />;
  if (!data) return <AdminLoadingState ko={ko} />;

  return (
    <SettlementTableBox
      footer={
        <SettlementPager
          total={num(data.total_buckets)}
          offset={offset}
          pageSize={SETTLEMENT_LEDGER_PAGE_SIZE}
          onOffset={setOffset}
          disabled={loading}
        />
      }
    >
      <MemberHead first={t(unitLabelKey(unit))} includeTest={includeTest} />
      <tbody>
        <tr className={TR_TOTAL} data-settlement-total="member">
          <td className={TD}>
            {t("admin_fin_settle_period_total")}
            {num(data.totals?.orphan_count) > 0 ? (
              <>
                {" "}
                <FlagBadge tone="danger">
                  {t("admin_fin_settle_badge_orphan_n", { n: formatSettlementInt(data.totals?.orphan_count) })}
                </FlagBadge>
              </>
            ) : null}
          </td>
          <MemberCells r={data.totals} members={num(data.totals?.members)} includeTest={includeTest} />
        </tr>
        {data.rows.length === 0 ? (
          <SettlementEmptyRow colSpan={memberColCount(includeTest)}>{t("admin_fin_settle_member_ledger_empty")}</SettlementEmptyRow>
        ) : (
          data.rows.map((r) => {
            const b = String(r.b ?? "");
            return (
              <tr key={b} {...rowGoProps(() => onOpenStatement(settlementBucketRange(b, unit)))} data-settlement-bucket={b}>
                <td className={TD}>{settlementBucketLabel(b, unit, weekdays)} ›</td>
                <MemberCells r={r} members={num(r.members)} includeTest={includeTest} />
              </tr>
            );
          })
        )}
      </tbody>
    </SettlementTableBox>
  );
}

/** 회원 목록 — 원장·충전 기록이 있는 회원, 검색, 보유 포인트 많은 순 */
function MemberList({
  from,
  to,
  includeTest,
  onOpenMember,
}: {
  from: string | null;
  to: string | null;
  includeTest: boolean;
  onOpenMember: (id: string) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const srcArchive = useSettlementSource().archive;
  const listKey = `${from}|${to}|${includeTest}|${srcArchive}`;
  const [prevPeriod, setPrevPeriod] = useState(listKey);
  if (prevPeriod !== listKey) {
    setPrevPeriod(listKey);
    setOffset(0);
  }
  useEffect(() => {
    const id = window.setTimeout(() => {
      setQ(input.trim());
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(id);
  }, [input]);
  const query = settlementQuery({ view: "member_list", from, to, q, test: includeTest, limit: SETTLEMENT_LIST_PAGE_SIZE, offset });
  const { data, error, status, loading, reload } = useSettlementFetch<MemberListPage>(query);

  return (
    <div className="space-y-2">
      <input
        className="h-9 w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 text-[13px] sm:w-64"
        placeholder={t("admin_fin_settle_member_search_placeholder")}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        data-settlement-member-search="1"
      />
      {error ? (
        <AdminErrorState ko={ko} code={error} httpStatus={status} onRetry={() => void reload()} />
      ) : !data ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <SettlementTableBox
          footer={
            <SettlementPager
              total={num(data.total)}
              offset={offset}
              pageSize={SETTLEMENT_LIST_PAGE_SIZE}
              onOffset={setOffset}
              disabled={loading}
              lead={t("admin_fin_settle_list_sorted_balance", { n: formatSettlementInt(data.total) })}
            />
          }
        >
          <thead>
            <tr className={SIDE_TH_CLASS.member}>
              <th className={TH}>{t("admin_fin_settle_member_col")}</th>
              <th className={TH}>{t("admin_fin_settle_balance_p")}</th>
              <th className={TH}>{t("admin_fin_settle_charge_php")}</th>
              <th className={TH}>{t("admin_fin_settle_credit_p")}</th>
              <th className={TH}>{t("admin_fin_settle_debit_p")}</th>
              <th className={TH}>{t("admin_fin_settle_net_p")}</th>
              <th className={`${TH} !text-left`}>{t("admin_fin_settle_badges_col")}</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-sam-muted">
                  {t("admin_fin_settle_member_list_empty")}
                </td>
              </tr>
            ) : (
              data.rows.map((r) => (
                <tr key={r.user_id} {...rowGoProps(() => onOpenMember(r.user_id))} data-settlement-member={r.user_id}>
                  <td className={TD}>
                    <SideBadge side="member">{t("admin_fin_settle_member")}</SideBadge>{" "}
                    {r.name || t("admin_fin_settle_unknown_name")} ›
                  </td>
                  <td className={`${TD} font-bold ${negClass(num(r.balance))}`}>{formatSettlementInt(r.balance)}</td>
                  <td className={TD}>{formatSettlementPhp(r.charge_php)}</td>
                  <td className={TD}>{formatSettlementInt(r.credit, { signed: true })}</td>
                  <td className={`${TD} ${negClass(num(r.debit))}`}>{formatSettlementInt(r.debit)}</td>
                  <td className={`${TD} ${negClass(num(r.net))}`}>{formatSettlementInt(r.net, { signed: true })}</td>
                  <td className={`${TD_LEFT} space-x-1`}>
                    {num(r.balance) < 0 ? <FlagBadge tone="danger">{t("admin_fin_settle_badge_negative")}</FlagBadge> : null}
                    {num(r.orphan_count) > 0 ? <FlagBadge tone="danger">{t("admin_fin_settle_badge_orphan")}</FlagBadge> : null}
                    {num(r.test_count) > 0 ? <FlagBadge tone="neutral">{t("admin_fin_settle_badge_test_credit")}</FlagBadge> : null}
                    {num(r.sandbox_php) > 0 ? <FlagBadge tone="neutral">{t("admin_fin_settle_badge_sandbox")}</FlagBadge> : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </SettlementTableBox>
      )}
    </div>
  );
}

/** 회원 정산 상세 — 타일 + 그 회원 장부 + 기존 화면 링크(회원 상세 · 포인트 조정) */
function MemberDetail({
  userId,
  from,
  to,
  unit,
  includeTest,
  onUnit,
  onBack,
  onOpenStatement,
  onOpenPointView,
  onOpenAdjust,
}: {
  userId: string;
  from: string | null;
  to: string | null;
  unit: SettlementUnit;
  includeTest: boolean;
  onUnit: (u: SettlementUnit) => void;
  onBack: () => void;
  onOpenStatement: (range: { from: string; to: string }) => void;
  onOpenPointView: () => void;
  onOpenAdjust: (current: { name: string; balance: number }) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  // 아래 장부 첫 쪽과 같은 주소 → 요청 1건으로 함께 받는다 (합계·잔액은 장부 응답에 들어 있다)
  const query = settlementQuery({
    view: "member_ledger",
    from,
    to,
    unit,
    user_id: userId,
    test: includeTest,
    limit: SETTLEMENT_LEDGER_PAGE_SIZE,
    offset: 0,
  });
  const src = useSettlementSource();
  const { data: fresh, error, status, reload } = useSettlementFetch<MemberLedgerPage>(query);
  // 일·주·월만 바꾸면 합계 칸 값은 같다 → 다시 읽는 동안 마지막 값을 보인다 (기간·회원·전환이 바뀌면 버림)
  const tilesKey = `${from}|${to}|${userId}|${includeTest}|${src.archive}`;
  const [kept, setKept] = useState<{ key: string; data: MemberLedgerPage } | null>(null);
  if (fresh && (kept?.key !== tilesKey || kept.data !== fresh)) setKept({ key: tilesKey, data: fresh });
  const data = fresh ?? (kept?.key === tilesKey ? kept.data : null);
  const name = data?.member?.name || t("admin_fin_settle_unknown_name");
  const tot = data?.totals;

  // 재감사 v2 §1-6: 포인트 조정 = 돈 처리(재무 키 단일 가드) — 권한 없으면 버튼을 막고 이유를 보인다 (예전: 열리고 저장 403)
  const moneyGuard = useAdminWriteGuard(ADMIN_MONEY_ACTION_ROUTE);
  return (
    <div className="space-y-3" data-settlement-member-detail={userId}>
      <div className="flex flex-wrap items-center gap-2">
        <AdminActionButton variant="secondary" size="sm" onClick={onBack}>
          {t("admin_fin_settle_back_member_list")}
        </AdminActionButton>
        <h2 className="flex min-w-0 items-center gap-2 text-[16px] font-bold text-sam-fg">
          <SideBadge side="member">{t("admin_fin_settle_member")}</SideBadge>
          <span className="truncate">{name}</span>
        </h2>
        <span className="ml-auto flex flex-wrap gap-2">
          <AdminActionButton variant="secondary" size="sm" onClick={onOpenPointView} data-settlement-member-view="1">
            {t("admin_fin_settle_open_member_points")}
          </AdminActionButton>
          <AdminActionButton
            variant="primary"
            size="sm"
            {...moneyGuard.buttonProps}
            disabled={!fresh || src.archive || moneyGuard.buttonProps.disabled}
            title={src.archive ? t("admin_fin_settle_archive_no_adjust") : moneyGuard.buttonProps.title}
            onClick={() => {
              if (!moneyGuard.allowed) return;
              onOpenAdjust({ name, balance: num(fresh?.balance) });
            }}
            data-settlement-member-adjust="1"
          >
            {t("admin_fin_settle_adjust_points")}
          </AdminActionButton>
        </span>
      </div>
      {error ? (
        <AdminErrorState ko={ko} code={error} httpStatus={status} onRetry={() => void reload()} />
      ) : !data ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <SettlementCard
          side="member"
          title={t("admin_fin_settle_member_settlement")}
          aside={periodText(from, to, t("admin_fin_settle_period_all"))}
        >
          <SettlementTiles
            tiles={[
              { label: t("admin_fin_settle_balance_p"), value: formatSettlementInt(data.balance), side: "member", negative: num(data.balance) < 0 },
              {
                label: t("admin_fin_settle_charge_php"),
                value: formatSettlementPhp(tot?.charge_php),
                note: t("admin_fin_settle_count_n", { n: formatSettlementInt(tot?.charge_count) }),
                side: "member",
              },
              { label: t("admin_fin_settle_credit_p"), value: formatSettlementInt(tot?.credit, { signed: true }), side: "member" },
              { label: t("admin_fin_settle_debit_p"), value: formatSettlementInt(tot?.debit), side: "member", negative: num(tot?.debit) < 0 },
            ]}
          />
        </SettlementCard>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex-1 text-[16px] font-semibold text-sam-fg">{t("admin_fin_settle_member_ledger")}</h3>
        <UnitChips unit={unit} onUnit={onUnit} />
      </div>
      <MemberLedgerTable from={from} to={to} unit={unit} userId={userId} includeTest={includeTest} onOpenStatement={onOpenStatement} />
    </div>
  );
}

const MV_CAT_KEYS: Record<MemberPointCategory, MessageKey> = {
  charge: "admin_fin_settle_mv_cat_charge",
  admin: "admin_fin_settle_mv_cat_admin",
  reward: "admin_fin_settle_mv_cat_reward",
  reclaim: "admin_fin_settle_mv_cat_reclaim",
  ad: "admin_fin_settle_mv_cat_ad",
  promotion: "admin_fin_settle_mv_cat_promotion",
  gift: "admin_fin_settle_mv_cat_gift",
  other: "admin_fin_settle_mv_cat_other",
  test: "admin_fin_settle_mv_cat_test",
};

const MV_PAGE_SIZE = 50;

/** 회원 「내 포인트」 화면 — 회원 화면과 같은 원장 합계 · 날짜·분류별 줄 */
function MemberPointViewDrawer({ userId, onClose }: { userId: string | null; onClose: () => void }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  // 「실제」면 시험 지급 줄을 빼고 보인다 (장부와 같은 기준 · 주소 test=1)
  const includeTestFromUrl = parseSettlementIncludeTest(useSearchParams()?.get("test"));
  const [offset, setOffset] = useState(0);
  const [prevUser, setPrevUser] = useState(userId);
  if (prevUser !== userId) {
    setPrevUser(userId);
    setOffset(0);
  }
  const { data, error, status, loading, reload } = useSettlementFetch<MemberPointLinesPage>(
    userId
      ? settlementQuery({ view: "member_points", user_id: userId, test: includeTestFromUrl, limit: MV_PAGE_SIZE, offset })
      : null
  );
  const name = data?.member?.name || t("admin_fin_settle_unknown_name");
  return (
    <AdminDetailDrawer
      open={userId != null}
      onClose={onClose}
      ko={ko}
      title={data ? t("admin_fin_settle_member_view_title", { name }) : t("admin_fin_settle_open_member_points")}
    >
      {error ? (
        <AdminErrorState ko={ko} code={error} httpStatus={status} onRetry={() => void reload()} />
      ) : !data ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <div className="mx-auto max-w-[390px] space-y-2" data-settlement-member-point-view={userId ?? ""}>
          <div className="overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface">
            <div className={`px-3.5 py-2.5 text-[14px] font-bold ${SIDE_TH_CLASS.member}`}>{t("admin_fin_settle_member_view_head", { name })}</div>
            <div className="flex items-center justify-between border-b border-sam-border px-3.5 py-2.5">
              <span className="text-[13px] text-sam-muted">{t("admin_fin_settle_member_view_available_p")}</span>
              <span className={`text-[20px] font-bold tabular-nums ${negClass(num(data.balance))}`}>{formatSettlementInt(data.balance)}</span>
            </div>
            {data.rows.length === 0 ? (
              <div className="px-3.5 py-2.5 text-[13px] text-sam-muted">{t("admin_fin_settle_member_view_empty")}</div>
            ) : (
              data.rows.map((r) => (
                <div key={`${r.d}|${r.cat}`} className="flex items-center justify-between gap-2 border-b border-sam-border px-3.5 py-2.5 text-[13px]">
                  <span>
                    {String(r.d).slice(5)} · {t(MV_CAT_KEYS[r.cat] ?? "admin_fin_settle_mv_cat_other")} ·{" "}
                    {t("admin_fin_settle_count_n", { n: formatSettlementInt(r.n) })}
                    {num(r.orphan_n) > 0 ? (
                      <>
                        {" "}
                        <FlagBadge tone="danger">{t("admin_fin_settle_badge_orphan")}</FlagBadge>
                      </>
                    ) : null}
                  </span>
                  <span className={`tabular-nums ${negClass(num(r.amount))}`}>{formatSettlementInt(r.amount, { signed: true })}</span>
                </div>
              ))
            )}
          </div>
          {num(data.total) > MV_PAGE_SIZE ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-sam-muted">
              <SettlementPager total={num(data.total)} offset={offset} pageSize={MV_PAGE_SIZE} onOffset={setOffset} disabled={loading} />
            </div>
          ) : null}
          <p className="text-[12px] text-sam-muted">{t("admin_fin_settle_member_view_note")}</p>
        </div>
      )}
    </AdminDetailDrawer>
  );
}

type AdjustTarget = { userId: string; name: string; balance: number };

/** 포인트 조정 — 입력 → 확인(전 → 후) → 결과. 확인 1회당 멱등 키 1개 (두 번 눌러도 1건) */
function MemberPointAdjustDrawer({
  target,
  onClose,
  onDone,
}: {
  target: AdjustTarget | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [step, setStep] = useState<"form" | "confirm" | "done">("form");
  const [sign, setSign] = useState<1 | -1>(1);
  const [amountRaw, setAmountRaw] = useState("");
  const [publicReason, setPublicReason] = useState("");
  const [memo, setMemo] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [idemKey, setIdemKey] = useState("");
  const [after, setAfter] = useState<number | null>(null);
  const [prevTarget, setPrevTarget] = useState(target);
  if (prevTarget !== target) {
    setPrevTarget(target);
    setStep("form");
    setSign(1);
    setAmountRaw("");
    setPublicReason("");
    setMemo("");
    setErr("");
    setAfter(null);
  }
  const amount = Math.trunc(Math.abs(Number(amountRaw) || 0));
  const reason = publicReason.trim();
  const expectedAfter = target ? target.balance + sign * amount : 0;

  const next = () => {
    if (!amount || reason.length < 2) {
      setErr(t("admin_fin_settle_adjust_required"));
      return;
    }
    setErr("");
    setIdemKey(`admin_point:${crypto.randomUUID()}`);
    setStep("confirm");
  };

  const submitAdjust = async () => {
    if (!target || busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(target.userId)}/points`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delta: sign * amount, reason, adminMemo: memo.trim(), idempotencyKey: idemKey }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; balance?: number | null };
      if (!res.ok || !j.ok) {
        setErr(resolveAdminApiErrorMessage(j.error, t, "admin_users_action_failed"));
        return;
      }
      setAfter(j.balance ?? expectedAfter);
      setStep("done");
      onDone();
    } catch {
      setErr(t("admin_fin_settle_network_error"));
    } finally {
      setBusy(false);
    }
  };

  const fieldCls = "w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-2 text-[13px]";
  const labelCls = "mb-1 mt-2.5 block text-[12px] text-sam-muted";

  return (
    <AdminDetailDrawer
      open={target != null}
      onClose={onClose}
      ko={ko}
      title={target ? t("admin_fin_settle_adjust_title", { name: target.name }) : ""}
      dirty={step === "form" && (amountRaw !== "" || publicReason !== "" || memo !== "")}
      pending={busy}
      primaryActions={
        step === "form" ? (
          <AdminActionButton variant="primary" size="sm" onClick={next} data-settlement-adjust-next="1">
            {t("admin_fin_settle_adjust_next")}
          </AdminActionButton>
        ) : step === "confirm" ? (
          <span className="flex gap-2">
            <AdminActionButton variant="secondary" size="sm" disabled={busy} onClick={() => setStep("form")}>
              {t("admin_fin_settle_adjust_back")}
            </AdminActionButton>
            <AdminActionButton
              variant={sign < 0 ? "danger" : "primary"}
              size="sm"
              disabled={busy}
              onClick={() => void submitAdjust()}
              data-settlement-adjust-confirm="1"
            >
              {t("admin_fin_settle_adjust_confirm")}
            </AdminActionButton>
          </span>
        ) : (
          <AdminActionButton variant="secondary" size="sm" onClick={onClose}>
            {t("admin_fin_settle_adjust_to_member")}
          </AdminActionButton>
        )
      }
    >
      {target ? (
        <div className="space-y-2" data-settlement-adjust-step={step}>
          {step === "form" ? (
            <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-3">
              <div className="text-[13px]">
                <b>{target.name}</b> · {t("admin_fin_settle_adjust_now_p", { n: formatSettlementInt(target.balance) })}
              </div>
              <label className={labelCls}>
                {t("admin_fin_settle_adjust_kind")}
                <select className={`${fieldCls} mt-1`} value={String(sign)} onChange={(e) => setSign(e.target.value === "-1" ? -1 : 1)}>
                  <option value="1">{t("admin_fin_settle_adjust_credit")}</option>
                  <option value="-1">{t("admin_fin_settle_adjust_debit")}</option>
                </select>
              </label>
              <label className={labelCls}>
                {t("admin_fin_settle_adjust_amount_p")}
                <input
                  className={`${fieldCls} mt-1`}
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={amountRaw}
                  onChange={(e) => setAmountRaw(e.target.value)}
                />
              </label>
              <label className={labelCls}>
                {t("admin_fin_settle_adjust_public_reason")}
                <input
                  className={`${fieldCls} mt-1`}
                  maxLength={500}
                  placeholder={t("admin_fin_settle_adjust_reason_placeholder")}
                  value={publicReason}
                  onChange={(e) => setPublicReason(e.target.value)}
                />
              </label>
              <label className={labelCls}>
                {t("admin_fin_settle_adjust_memo")}
                <textarea className={`${fieldCls} mt-1`} rows={2} maxLength={500} value={memo} onChange={(e) => setMemo(e.target.value)} />
              </label>
            </div>
          ) : (
            <SettlementCard side="neutral" title={t(step === "confirm" ? "admin_fin_settle_adjust_confirm_head" : "admin_fin_settle_adjust_done_head")}>
              <dl className="grid grid-cols-[1fr_auto] text-[13px]">
                {(step === "confirm"
                  ? [
                      { k: t("admin_fin_settle_member"), v: target.name },
                      {
                        k: t(sign > 0 ? "admin_fin_settle_adjust_credit_p" : "admin_fin_settle_adjust_debit_p"),
                        v: formatSettlementInt(sign * amount, { signed: true }),
                        neg: sign < 0,
                      },
                      {
                        k: t("admin_fin_settle_adjust_before_after_p"),
                        v: `${formatSettlementInt(target.balance)} → ${formatSettlementInt(expectedAfter)}`,
                      },
                      { k: t("admin_fin_settle_adjust_public_reason"), v: reason },
                      { k: t("admin_fin_settle_adjust_memo"), v: memo.trim() || "—" },
                      { k: t("admin_fin_settle_adjust_record_at"), v: t("admin_fin_settle_adjust_record_at_value") },
                    ]
                  : [
                      { k: t("admin_fin_settle_member"), v: target.name },
                      { k: t("admin_fin_settle_adjust_result_p"), v: formatSettlementInt(after ?? expectedAfter) },
                    ]
                ).map((row) => (
                  <div key={row.k} className="contents">
                    <dt className="border-b border-sam-border px-3 py-1.5">{row.k}</dt>
                    <dd className={`border-b border-sam-border px-3 py-1.5 text-right font-semibold tabular-nums ${"neg" in row && row.neg ? "text-sam-danger" : ""}`}>
                      {row.v}
                    </dd>
                  </div>
                ))}
              </dl>
            </SettlementCard>
          )}
          {err ? <p className="text-[12px] font-semibold text-sam-danger">{err}</p> : null}
        </div>
      ) : null}
    </AdminDetailDrawer>
  );
}

/** 회원 정산서 (기간 하나) — 그 기간 변동이 있는 회원 목록. 하루면 전날·다음날 이동 */
function MemberStatementDrawer({
  range,
  includeTest,
  onRange,
  onClose,
  onOpenMember,
}: {
  range: StatementRange | null;
  includeTest: boolean;
  onRange: (r: StatementRange) => void;
  onClose: () => void;
  onOpenMember: (id: string) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [offset, setOffset] = useState(0);
  const srcArchive = useSettlementSource().archive;
  const rangeKey = range ? `${range.from}|${range.to}|${range.userId ?? ""}|${includeTest}|${srcArchive}` : "";
  const [prevRangeKey, setPrevRangeKey] = useState(rangeKey);
  if (prevRangeKey !== rangeKey) {
    setPrevRangeKey(rangeKey);
    setOffset(0);
  }
  // 회원 상세에서 연 정산서 = 그 회원만 (user_id · 목록 검색 q 에 회원 id)
  const totalsQuery = range
    ? settlementQuery({ view: "member_ledger", from: range.from, to: range.to, user_id: range.userId, test: includeTest, limit: 1 })
    : null;
  const listQuery = range
    ? settlementQuery({
        view: "member_list",
        from: range.from,
        to: range.to,
        q: range.userId,
        test: includeTest,
        active: true,
        limit: SETTLEMENT_LIST_PAGE_SIZE,
        offset,
      })
    : null;
  const totals = useSettlementFetch<MemberLedgerPage>(totalsQuery);
  const list = useSettlementFetch<MemberListPage>(listQuery);
  const isDay = range != null && range.from === range.to;
  const tot = totals.data?.totals;

  return (
    <AdminDetailDrawer
      open={range != null}
      onClose={onClose}
      ko={ko}
      title={range ? t("admin_fin_settle_member_statement_title", { period: periodText(range.from, range.to, "") }) : ""}
      primaryActions={
        isDay && range ? (
          <span className="flex gap-2">
            <AdminActionButton variant="secondary" size="sm" onClick={() => onRange({ from: shiftDay(range.from, -1), to: shiftDay(range.from, -1), userId: range.userId })}>
              {t("admin_fin_settle_prev_day")}
            </AdminActionButton>
            <AdminActionButton variant="secondary" size="sm" onClick={() => onRange({ from: shiftDay(range.from, 1), to: shiftDay(range.from, 1), userId: range.userId })}>
              {t("admin_fin_settle_next_day")}
            </AdminActionButton>
          </span>
        ) : undefined
      }
    >
      <div className="space-y-3" data-settlement-member-statement="1">
        {totals.error || list.error ? (
          <AdminErrorState
            ko={ko}
            code={totals.error ?? list.error}
            onRetry={() => {
              void totals.reload();
              void list.reload();
            }}
          />
        ) : !totals.data || !list.data ? (
          <AdminLoadingState ko={ko} />
        ) : (
          <>
            <SettlementCard side="member" title={t("admin_fin_settle_member")} aside={t("admin_fin_settle_member_count", { n: formatSettlementInt(tot?.members) })}>
              <SettlementTiles
                tiles={[
                  { label: t("admin_fin_settle_charge_php"), value: formatSettlementPhp(tot?.charge_php), side: "member" },
                  { label: t("admin_fin_settle_credit_p"), value: formatSettlementInt(tot?.credit, { signed: true }), side: "member" },
                  { label: t("admin_fin_settle_debit_p"), value: formatSettlementInt(tot?.debit), side: "member", negative: num(tot?.debit) < 0 },
                  { label: t("admin_fin_settle_net_p"), value: formatSettlementInt(tot?.net, { signed: true }), side: "member", negative: num(tot?.net) < 0 },
                ]}
              />
            </SettlementCard>
            <SettlementTableBox
              footer={
                <SettlementPager
                  total={num(list.data.total)}
                  offset={offset}
                  pageSize={SETTLEMENT_LIST_PAGE_SIZE}
                  onOffset={setOffset}
                  disabled={list.loading}
                />
              }
            >
              <MemberHead first={t("admin_fin_settle_member_col")} includeTest={includeTest} />
              <tbody>
                {list.data.rows.length === 0 ? (
                  <tr>
                    <td colSpan={memberColCount(includeTest)} className="px-3 py-6 text-center text-sam-muted">
                      {t("admin_fin_settle_no_change")}
                    </td>
                  </tr>
                ) : (
                  list.data.rows.map((r) => (
                    <tr key={r.user_id} {...rowGoProps(() => onOpenMember(r.user_id))}>
                      <td className={TD}>
                        <SideBadge side="member">{t("admin_fin_settle_member")}</SideBadge> {r.name || t("admin_fin_settle_unknown_name")} ›
                      </td>
                      <MemberCells r={r} members={null} includeTest={includeTest} />
                    </tr>
                  ))
                )}
              </tbody>
            </SettlementTableBox>
          </>
        )}
      </div>
    </AdminDetailDrawer>
  );
}

export function SettlementMemberPanel({
  from,
  to,
  unit,
  includeTest,
  onUnit,
  memberId,
  onOpenMember,
  onAdjusted,
}: {
  from: string | null;
  to: string | null;
  unit: SettlementUnit;
  includeTest: boolean;
  onUnit: (u: SettlementUnit) => void;
  memberId: string | null;
  onOpenMember: (id: string | null) => void;
  /** 포인트 조정 뒤 위쪽 요약(보유 포인트)도 다시 읽는다 */
  onAdjusted?: () => void;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<"ledger" | "list">("ledger");
  const [statement, setStatement] = useState<StatementRange | null>(null);
  const [pointView, setPointView] = useState<string | null>(null);
  const [adjust, setAdjust] = useState<AdjustTarget | null>(null);
  const [rev, setRev] = useState(0);
  const openMember = useCallback(
    (id: string) => {
      setStatement(null);
      setPointView(null);
      setAdjust(null);
      setView("list");
      onOpenMember(id);
    },
    [onOpenMember]
  );

  return (
    <div className="space-y-3" data-settlement-panel="member">
      {memberId ? (
        <MemberDetail
          key={`${memberId}:${rev}`}
          userId={memberId}
          from={from}
          to={to}
          unit={unit}
          includeTest={includeTest}
          onOpenPointView={() => setPointView(memberId)}
          onOpenAdjust={(cur) => setAdjust({ userId: memberId, ...cur })}
          onUnit={onUnit}
          onBack={() => {
            setView("list");
            onOpenMember(null);
          }}
          onOpenStatement={(range) => setStatement({ ...range, userId: memberId })}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex gap-1">
              <AdminChipButton selected={view === "ledger"} onClick={() => setView("ledger")}>
                {t("admin_fin_settle_member_ledger")}
              </AdminChipButton>
              <AdminChipButton selected={view === "list"} onClick={() => setView("list")}>
                {t("admin_fin_settle_member_list")}
              </AdminChipButton>
            </span>
            <span className="flex-1" />
            {view === "ledger" ? <UnitChips unit={unit} onUnit={onUnit} /> : null}
          </div>
          {view === "ledger" ? (
            <MemberLedgerTable key={rev} from={from} to={to} unit={unit} userId={null} includeTest={includeTest} onOpenStatement={setStatement} />
          ) : (
            <MemberList key={rev} from={from} to={to} includeTest={includeTest} onOpenMember={openMember} />
          )}
        </>
      )}
      <MemberStatementDrawer
        range={statement}
        includeTest={includeTest}
        onRange={setStatement}
        onClose={() => setStatement(null)}
        onOpenMember={openMember}
      />
      <MemberPointViewDrawer userId={pointView} onClose={() => setPointView(null)} />
      <MemberPointAdjustDrawer target={adjust} onClose={() => setAdjust(null)} onDone={() => {
          setRev((n) => n + 1);
          onAdjusted?.();
        }}
      />
    </div>
  );
}
