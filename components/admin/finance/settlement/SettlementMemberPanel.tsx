"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminDetailDrawer } from "@/components/admin/ui/AdminDetailDrawer";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  MEMBER_POINT_CATEGORIES,
  SETTLEMENT_LEDGER_PAGE_SIZE,
  SETTLEMENT_LIST_PAGE_SIZE,
  formatSettlementInt,
  formatSettlementPhp,
  memberCategoryValue,
  settlementBucketLabel,
  settlementBucketRange,
  settlementQuery,
  shiftDay,
  num,
  type MemberLedgerAgg,
  type MemberLedgerPage,
  type MemberListPage,
  type MemberPointCategory,
  type SettlementUnit,
} from "@/lib/finance/settlement/settlement-contract";
import {
  FlagBadge,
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
};

const MEMBER_COLS = 2 + MEMBER_POINT_CATEGORIES.length + 2;

function MemberHead({ first }: { first: string }) {
  const { t } = useI18n();
  return (
    <thead>
      <tr className={SIDE_TH_CLASS.member}>
        <th className={TH}>{first}</th>
        <th className={TH}>{t("admin_fin_settle_charge_php")}</th>
        {MEMBER_POINT_CATEGORIES.map((c) => (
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

function MemberCells({ r, members }: { r: Partial<MemberLedgerAgg>; members?: number | null }) {
  const net = num(r.net);
  return (
    <>
      <td className={TD}>{formatSettlementPhp(r.charge_php)}</td>
      {MEMBER_POINT_CATEGORIES.map((c) => {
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

/** 회원 장부 — 일·주·월 줄, 맨 위 기간 합계 고정, 31줄 쪽 넘김. 줄 → 그 기간 회원 정산서 */
export function MemberLedgerTable({
  from,
  to,
  unit,
  userId,
  onOpenStatement,
}: {
  from: string | null;
  to: string | null;
  unit: SettlementUnit;
  userId: string | null;
  onOpenStatement: (range: { from: string; to: string }) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const weekdays = useWeekdayNames();
  const key = `${from}|${to}|${unit}|${userId}`;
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
      <MemberHead first={t(unitLabelKey(unit))} />
      <tbody>
        <tr className={TR_TOTAL} data-settlement-total="member">
          <td className={TD}>{t("admin_fin_settle_period_total")}</td>
          <MemberCells r={data.totals} members={num(data.totals?.members)} />
        </tr>
        {data.rows.length === 0 ? (
          <tr>
            <td colSpan={MEMBER_COLS} className="px-3 py-6 text-center text-sam-muted">
              {t("admin_fin_settle_member_ledger_empty")}
            </td>
          </tr>
        ) : (
          data.rows.map((r) => {
            const b = String(r.b ?? "");
            return (
              <tr key={b} {...rowGoProps(() => onOpenStatement(settlementBucketRange(b, unit)))} data-settlement-bucket={b}>
                <td className={TD}>{settlementBucketLabel(b, unit, weekdays)} ›</td>
                <MemberCells r={r} members={num(r.members)} />
              </tr>
            );
          })
        )}
      </tbody>
    </SettlementTableBox>
  );
}

/** 회원 목록 — 원장·충전 기록이 있는 회원, 검색, 보유 포인트 많은 순 */
function MemberList({ from, to, onOpenMember }: { from: string | null; to: string | null; onOpenMember: (id: string) => void }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [prevPeriod, setPrevPeriod] = useState(`${from}|${to}`);
  if (prevPeriod !== `${from}|${to}`) {
    setPrevPeriod(`${from}|${to}`);
    setOffset(0);
  }
  useEffect(() => {
    const id = window.setTimeout(() => {
      setQ(input.trim());
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(id);
  }, [input]);
  const query = settlementQuery({ view: "member_list", from, to, q, limit: SETTLEMENT_LIST_PAGE_SIZE, offset });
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
                    {num(r.sandbox_php) > 0 ? <FlagBadge tone="warning">{t("admin_fin_settle_badge_sandbox")}</FlagBadge> : null}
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
  onUnit,
  onBack,
  onOpenStatement,
}: {
  userId: string;
  from: string | null;
  to: string | null;
  unit: SettlementUnit;
  onUnit: (u: SettlementUnit) => void;
  onBack: () => void;
  onOpenStatement: (range: { from: string; to: string }) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const query = settlementQuery({ view: "member_ledger", from, to, unit, user_id: userId, limit: 1 });
  const { data, error, status, reload } = useSettlementFetch<MemberLedgerPage>(query);
  const name = data?.member?.name || t("admin_fin_settle_unknown_name");
  const tot = data?.totals;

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
          <AdminActionLink variant="secondary" size="sm" href={`/admin/users/${encodeURIComponent(userId)}`}>
            {t("admin_fin_settle_open_member")}
          </AdminActionLink>
          <AdminActionLink variant="primary" size="sm" href={`/admin/users/${encodeURIComponent(userId)}?tab=points`}>
            {t("admin_fin_settle_adjust_points")}
          </AdminActionLink>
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
      <MemberLedgerTable from={from} to={to} unit={unit} userId={userId} onOpenStatement={onOpenStatement} />
    </div>
  );
}

/** 회원 정산서 (기간 하나) — 그 기간 변동이 있는 회원 목록. 하루면 전날·다음날 이동 */
function MemberStatementDrawer({
  range,
  onRange,
  onClose,
  onOpenMember,
}: {
  range: { from: string; to: string } | null;
  onRange: (r: { from: string; to: string }) => void;
  onClose: () => void;
  onOpenMember: (id: string) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const totalsQuery = range ? settlementQuery({ view: "member_ledger", from: range.from, to: range.to, limit: 1 }) : null;
  const listQuery = range ? settlementQuery({ view: "member_list", from: range.from, to: range.to, active: true, limit: 200 }) : null;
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
            <AdminActionButton variant="secondary" size="sm" onClick={() => onRange({ from: shiftDay(range.from, -1), to: shiftDay(range.from, -1) })}>
              {t("admin_fin_settle_prev_day")}
            </AdminActionButton>
            <AdminActionButton variant="secondary" size="sm" onClick={() => onRange({ from: shiftDay(range.from, 1), to: shiftDay(range.from, 1) })}>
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
            <SettlementTableBox footer={<span>{t("admin_fin_settle_member_count", { n: formatSettlementInt(list.data.total) })}</span>}>
              <MemberHead first={t("admin_fin_settle_member_col")} />
              <tbody>
                {list.data.rows.length === 0 ? (
                  <tr>
                    <td colSpan={MEMBER_COLS} className="px-3 py-6 text-center text-sam-muted">
                      {t("admin_fin_settle_no_change")}
                    </td>
                  </tr>
                ) : (
                  list.data.rows.map((r) => (
                    <tr key={r.user_id} {...rowGoProps(() => onOpenMember(r.user_id))}>
                      <td className={TD}>
                        <SideBadge side="member">{t("admin_fin_settle_member")}</SideBadge> {r.name || t("admin_fin_settle_unknown_name")} ›
                      </td>
                      <MemberCells r={r} members={null} />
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
  onUnit,
  memberId,
  onOpenMember,
}: {
  from: string | null;
  to: string | null;
  unit: SettlementUnit;
  onUnit: (u: SettlementUnit) => void;
  memberId: string | null;
  onOpenMember: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<"ledger" | "list">("ledger");
  const [statement, setStatement] = useState<{ from: string; to: string } | null>(null);
  const openMember = useCallback(
    (id: string) => {
      setStatement(null);
      setView("list");
      onOpenMember(id);
    },
    [onOpenMember]
  );

  return (
    <div className="space-y-3" data-settlement-panel="member">
      {memberId ? (
        <MemberDetail
          userId={memberId}
          from={from}
          to={to}
          unit={unit}
          onUnit={onUnit}
          onBack={() => {
            setView("list");
            onOpenMember(null);
          }}
          onOpenStatement={setStatement}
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
            <MemberLedgerTable from={from} to={to} unit={unit} userId={null} onOpenStatement={setStatement} />
          ) : (
            <MemberList from={from} to={to} onOpenMember={openMember} />
          )}
        </>
      )}
      <MemberStatementDrawer range={statement} onRange={setStatement} onClose={() => setStatement(null)} onOpenMember={openMember} />
    </div>
  );
}
