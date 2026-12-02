# 처리 대기 숫자 DB 함수 수정안 (Owner 승인 · 2026-12-02 적용)

- 작성: 2026-12-02 PHT
- 대상: `public.admin_action_queue_counts(p jsonb)`. 상단 종, 전체 처리 대기함, 운영 홈이 모두 이 함수를 1회 호출합니다.
- 근거: 운영 DB 함수 정의 읽기 전용 조회(`pg_get_functiondef`)와 원장 함수 `admin_ads_ledger_rows`·`admin_delivery_ad_campaign_index` 정의.
  - 목록 쪽 조건: `lib/admin/ads-console/server/approval-queue.ts` · `load-ads-console.ts` · `list-model.ts`
  - 기준 코드: main `a78ae24`

## 1. 고칠 결함 3개

| # | 줄 | 지금 숫자 조건 | 누르면 열리는 목록 조건 | 판정 |
|---|---|---|---|---|
| 1 | 배달 광고 운영 | `admin_delivery_ad_campaign_index` 의 `list_bucket in (needs_creative, review)` | 승인 대기 화면. 원장 `admin_ads_ledger_rows` 에서 종류 `delivery_banner·delivery_sponsored`, `status_tab = 'pending'`(= `lifecycle_status` SUBMITTED·UNDER_REVIEW·CHANGES_REQUESTED), 삭제 아님 | **FAIL** (조건이 다름) |
| 2 | 팝업 승인 대기 | `platform_popup_owner_requests.request_status in (popup_statuses)` | 승인 대기 화면. 원장에서 종류 `popup_owner`, `status_tab = 'pending'`, 삭제 아님(캠페인 `pending_review` + 캠페인이 안 생긴 신청을 함께 셈) | **FAIL** (숫자는 신청서만 셈, 목록은 캠페인 검토까지 셈) |
| 3 | 사장님 이벤트 신청 | 함수에 칸이 없음 → 종·처리 대기함에 안 나옴 | `/admin/platform-event-owner-requests?status=pending` (= `request_status in (submitted, under_review)`) | **누락** |

- 지금 운영 값: 세 줄 모두 0건입니다(읽기 전용 조회, 12:3x PHT). 숫자가 0이라 지금은 어긋남이 화면에 드러나지 않을 뿐, 조건이 다르므로 대기 건이 생기면 숫자와 목록이 달라집니다.

## 2. 수정 내용

**원칙:** 숫자는 목록이 쓰는 **같은 원장 함수와 같은 거름**으로 셉니다. 1·2번은 원장 함수를 함수 안에서 한 번만 실행해 두 숫자를 함께 뽑고, 3번은 칸을 하나 더합니다.

- 앱 → DB 호출 수는 **그대로 1회**입니다. 종 요청 예산 4.0 은 바뀌지 않습니다.
- DB 안에서 원장 함수 1회 실행이 늘어납니다.
  - 지금 운영 데이터 기준 실측 42.7ms 입니다(`explain analyze`, 행 10개).
  - 종 응답에는 15초 공유 캐시가 있어, 캐시가 빌 때만 실행됩니다.

```sql
-- supabase/migrations/20271202170000_admin_action_queue_counts_ledger_parity.sql
-- 바뀌는 곳: delivery_ad_ops 블록 · platform_popup_pending 블록 → 원장 1회 실행(같은 거름), event_owner_requests 블록 추가
create or replace function public.admin_action_queue_counts(p jsonb)
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public'
as $function$ declare r jsonb := '{}'::jsonb; v bigint; v_rows jsonb; v_del bigint; v_pop bigint; begin
-- (store_charges … orders_attention · settlements_actionable · coin_withdrawals · partner_pending · messenger_actionable 블록은
--  지금 운영 정의와 한 글자도 바꾸지 않고 그대로 둔다 — 아래 전문 참고)
...
-- 감사 v3 (2026-12-02): 배달 광고 운영 · 팝업 승인 대기 = 승인 대기 화면과 같은 원장·같은 거름 (원장 1회 실행)
begin
  select count(*) filter (where l.kind in ('delivery_banner', 'delivery_sponsored')),
         count(*) filter (where l.kind = 'popup_owner')
    into v_del, v_pop
    from public.admin_ads_ledger_rows(
           array[]::uuid[],
           coalesce(nullif(p->>'delivery_ad_pending_asset', ''), 'delivery-ads/pending/admin-production'),
           now(),
           true) l
   where l.status_tab = 'pending'
     and coalesce(l.deleted, false) = false
     and l.kind in ('delivery_banner', 'delivery_sponsored', 'popup_owner');
  r := r || jsonb_build_object('delivery_ad_ops', v_del, 'platform_popup_pending', v_pop);
exception when undefined_function or undefined_table then
  r := r || jsonb_build_object('delivery_ad_ops', 0, 'platform_popup_pending', 0);
when others then
  r := r || jsonb_build_object('delivery_ad_ops', null, 'platform_popup_pending', null);
end;
-- 감사 v3 (2026-12-02): 사장님 이벤트 신청 (목록 ?status=pending = submitted·under_review)
begin
  select count(*) into v from public.platform_event_owner_requests t
   where t.request_status::text = any(array(select jsonb_array_elements_text(
           coalesce(p->'event_owner_request_statuses', '["submitted","under_review"]'::jsonb))));
  r := r || jsonb_build_object('event_owner_requests', v);
exception when undefined_table then r := r || jsonb_build_object('event_owner_requests', 0);
when others then r := r || jsonb_build_object('event_owner_requests', null);
end;
return r; end; $function$;
```

- **실제 파일 작성 방법:** 지금 운영 함수 전문(조회 결과)을 그대로 복사한 뒤, 기존 `delivery_ad_ops` 블록과 `platform_popup_pending` 블록 2개만 위 원장 블록으로 바꾸고 `event_owner_requests` 블록을 더합니다.
- **권한:** 지금과 같습니다(보안 정의자 아님, 서비스 키로만 호출). 원장 함수 `admin_ads_ledger_rows` 는 이미 SECURITY DEFINER 라 함수 안에서 그대로 부를 수 있습니다.

## 3. 같은 PR 의 코드 변경 (웹)

| 파일 | 내용 |
|---|---|
| `lib/admin/admin-action-queue-registry.ts` | `event_owner_requests` 분류를 되살립니다: 매장·입점 묶음, 심사하기, `listHref /admin/platform-event-owner-requests?status=pending`. `delivery_ad_ops` 와 팝업 줄의 FAIL 주석을 지웁니다. |
| `lib/admin/admin-action-queue.ts` | RPC 결과의 `event_owner_requests` 를 읽고, 요청 값에 `event_owner_request_statuses` 를 넣습니다. RPC 가 실패할 때 쓰는 표별 계산도 같은 조건으로 맞춥니다(원장 함수 1회 + 사장님 신청 건수 1회). 이 계산은 실패할 때만 돌아서 평소 호출 수에는 영향이 없습니다. |
| 문구 카탈로그 | `admin_queue_event_owner_requests_title·domain·cta` (ko·en) |
| 시험 | 숫자 = 목록 계약 시험 갱신(3줄), 종 요청 호출 수 그대로(1회) 확인 |

## 4. 적용 순서 · 되돌리기

1. 운영 DB 에 미리 돌려 보기
   - `begin; <create or replace …>; select public.admin_action_queue_counts(<현재 앱이 보내는 p>); rollback;`
   - 확인할 것: 결과에 세 키가 있는지, 값이 원장 직접 조회와 같은지
2. 적용 (Owner 승인 뒤)
   - 위 함수를 운영에 적용합니다. 적용 전에 지금 정의 전문을 `docs/audit/admin-queue-rpc-fix-2026-12-02.rollback.sql` 로 저장합니다.
   - 새 키가 늘어날 뿐이라 **지금 운영 코드와 호환**됩니다. 지금 코드는 `event_owner_requests` 를 무시합니다.
3. 코드 PR 1개 → 병합 1회(운영 빌드 1회)
4. 운영 확인 (메인관리자): 종 숫자 = 전체 처리 대기함 합계, 3줄 숫자 = 각 목록 건수

**되돌리기:** 저장해 둔 지금 정의로 `create or replace` 를 다시 실행합니다. 코드는 새 키가 없으면 0으로 표시합니다.

## 5. 범위 밖 (이번 수정안에 넣지 않음)

- 피드 광고 심사·거래 프로모 심사 줄은 11-24 에 원장 조건과 맞춘 별도 블록(주석 「광고 원장 신청 목록과 같게」)이 있어 이번에는 그대로 둡니다.

## 6. 적용 결과 (Owner 「승인」 2026-12-02)

- 운영 DB 미리 돌려 보기(되돌림): 기존 18칸 값이 적용 전과 같음, 새 칸 `event_owner_requests` 추가, 세 줄 모두 원장 직접 조회와 같은 0건(오류 칸 null 없음).
- 운영 DB 적용: 12:21 PHT. 적용 뒤 정의에 원장 함수·새 칸 있음, 옛 `platform_popup_owner_requests` 조건 없음(읽기 전용 확인).
- 파일: `supabase/migrations/20271202170000_admin_action_queue_counts_ledger_parity.sql`, 되돌리기 `docs/audit/admin-queue-rpc-fix-2026-12-02.rollback.sql`.
- 지금 운영 값이 세 줄 모두 0건이라, 대기 건이 있을 때의 숫자 = 목록 일치는 아직 운영 화면으로 보지 못했다(시험 계약으로만 고정).
