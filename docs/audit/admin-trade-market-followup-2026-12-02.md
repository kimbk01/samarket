# 어드민 마켓 v2 — 구현 후 추가 감사 (2026-12-02)

- 앞 단계: 설계 `admin-trade-market-audit-2026-12-02.md` 의 웹 1~8단계 = PR kimbk01/samarket#788 (독립 재감사 5회, 최종 트리 검증 통과, 자동 병합 등록).
- 이 문서: 설계에서 「별도 승인」으로 남긴 것과 구현하며 새로 확인한 것. **모두 운영 DB 변경 또는 운영 데이터 변경이라 Owner 승인 뒤에만 적용**한다.
- 근거: 운영 DB 읽기 전용 조회(12-02 15:3x~16:0x PHT) · main 코드.

## 1. 구현 중 설계와 다르게 한 것 (먼저 보고)

| 설계 | 실제 | 이유(증거) |
|---|---|---|
| F-5 거래 되돌리기 = 후기 삭제 대신 **숨김** | 후기 원본 전체를 `audit_logs.before_json` 에 남긴 **뒤 삭제** (기록 실패 시 아무것도 안 바꿈) | 운영 `transaction_reviews` 고유 인덱스 `(room_id, reviewer_id)`·`(product_id, reviewer_id, reviewee_id)`, `room_id NOT NULL` — 숨긴 행이 남으면 다시 거래한 두 사람이 후기를 못 씀(`trade-rating.ts:337` already_rated 409). 숨김 보존은 아래 D-4 승인 뒤 |

## 2. 운영 DB 변경 수정안 (승인 대상)

### D-1 판매 단계 정정을 한 번에 기록 (설계 B-6·B-7)

- 지금: `/api/admin/posts/[postId]/status`·`/trade-override` 가 `posts` 를 먼저 고치고 기록을 따로 씀(기록 실패해도 변경 남음). 「판매중으로」·「판매 취소」 때 `sold_buyer_id`·`sold_at` 을 지우지 않음(`status/route.ts:144-147`, `trade-override/route.ts:68-69`) — 운영 실례 「중고」(판매중 + 구매자 칸 남음). 「강제 완료」는 `sold_at` 을 안 씀(`:174-177`).
- 수정안: `admin_trade_post_moderate` 와 같은 틀(서비스 키만 · `for update` · 상태 조건 · 같은 트랜잭션 `audit_logs`)로 새 함수 1개.

```sql
create or replace function public.admin_trade_post_set_stage(
  p_post_id uuid, p_actor_id uuid, p_stage text, p_buyer_id uuid, p_reason text,
  p_expected_updated_at timestamptz default null, p_ip text default null, p_user_agent text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_row record; v_after record;
begin
  if (select auth.role()) is distinct from 'service_role' then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  if p_actor_id is null or p_stage not in ('inquiry', 'reserved', 'completed') then return jsonb_build_object('ok', false, 'error', 'invalid_input'); end if;
  if coalesce(length(trim(p_reason)), 0) < 2 then return jsonb_build_object('ok', false, 'error', 'reason_required'); end if;
  select id, status, seller_listing_state, sold_buyer_id, reserved_buyer_id, sold_at, updated_at into v_row
    from public.posts where id = p_post_id and community_topic_id is null for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_expected_updated_at is not null and v_row.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('ok', false, 'error', 'stale_state'); end if;
  if p_stage = 'completed' and p_buyer_id is null then return jsonb_build_object('ok', false, 'error', 'need_sold_buyer'); end if;
  update public.posts set
      seller_listing_state = p_stage,
      status = case when p_stage = 'completed' then 'sold' when status = 'sold' then 'active' else status end,
      sold_buyer_id = case when p_stage = 'completed' then p_buyer_id else null end,
      sold_at = case when p_stage = 'completed' then coalesce(sold_at, now()) else null end,
      reserved_buyer_id = case when p_stage = 'reserved' then reserved_buyer_id else null end,
      updated_at = now()
    where id = p_post_id
    returning status, seller_listing_state, sold_buyer_id, sold_at into v_after;
  insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, user_agent)
  values ('admin', p_actor_id, 'trade_post', p_post_id::text, 'trade_post.sale_stage_' || p_stage,
    jsonb_build_object('status', v_row.status, 'seller_listing_state', v_row.seller_listing_state, 'sold_buyer_id', v_row.sold_buyer_id, 'sold_at', v_row.sold_at),
    jsonb_build_object('status', v_after.status, 'seller_listing_state', v_after.seller_listing_state, 'sold_buyer_id', v_after.sold_buyer_id, 'sold_at', v_after.sold_at, 'reason', left(trim(p_reason), 1000)),
    left(p_ip, 80), left(p_user_agent, 500));
  return jsonb_build_object('ok', true, 'status', v_after.status, 'seller_listing_state', v_after.seller_listing_state);
end $$;
revoke all on function public.admin_trade_post_set_stage(uuid, uuid, text, uuid, text, timestamptz, text, text) from public, anon, authenticated;
```

- 같은 PR 웹 변경: 두 옛 API 를 이 함수 호출로 바꿈. 되돌리기 = `drop function`(옛 API 경로로 돌아감).
- 데이터 보정(같은 승인): 「판매중인데 구매자 칸 남음」 1건 `sold_buyer_id = null`.

### D-2 관리자 수정에 주제별 칸·지역 추가 (설계 PD-3)

- 지금: 운영 `admin_trade_post_edit` 수정 키 = content, images, is_free_share, is_price_offer, price, thumbnail_url, title, trade_category_id (본문 md5 41e69a82…). 부동산 보증금·월세, 차량 정보, 일자리 급여, 지역을 못 고침.
- 수정안: `p_patch ? 'meta'` 이면 글쓰기 폼 칸 정의(`TradeCategoryWriteForm` 의 주제별 칸)에 있는 키만 `meta || jsonb` 병합, `region`·`city`·`trade_lgu_id` 3칸 추가. 수정 전 값은 기존처럼 `trade_post_revisions` 에 남김. 허용 키는 API 가 그 글 주제의 수정 칸 정의(category_settings.field_composition → resolveTradeComposition)로 거른다 — 주제 칸 구성이 운영 설정에서 바뀌어도 맞도록 DB 함수에 상수로 두지 않는다(구현 때 결정).
- 같은 PR 웹 변경: 게시물 상세 수정 시트에 주제별 칸·지역(글쓰기 폼과 같은 칸).

### D-3 채팅 신고 큐 — 통합 신고(reports)도 거래 방만 (설계 C-1)

- 지금: `admin_chat_report_queue_page` (md5 ae995270…) 의 reports 원천은 `domain = 'trade'` 이면 방 종류를 보지 않고 모든 채팅방 신고를 넣는다.
- 수정안: reports 원천 조건에 `exists (select 1 from product_chats pc where pc.id = r.room_id) or exists (select 1 from community_messenger_rooms rm where rm.id = r.room_id and rm.chat_domain = 'trade')` 추가(domain=trade 일 때만). 같은 PR 에서 거래 내역 「신고」 집계(`loadTradeDealChatReportHits`)도 같은 조건.

### D-4 후기 숨김 보존 (F-5 를 설계대로)

- 수정안: 고유 인덱스 2개를 `where not is_hidden_by_admin` 부분 인덱스로 교체 + 앱의 후기 읽기 중 숨김을 거르지 않는 곳(`trade-rating.ts:232`, `app/api/my/sales/route.ts:90`, `lib/mypage/buyer-review-flag.ts:13`)에 `is_hidden_by_admin = false` 추가 → 그 뒤 거래 되돌리기를 「숨김」으로 되돌림.
- 위험: 인덱스 교체 중 잠깐 중복 방지 없음 → `create unique index concurrently … where not is_hidden_by_admin` 먼저, 옛 인덱스 삭제는 뒤.

### D-5 탈퇴 회원 판정 DB 함수 (규모 대비)

- 지금: 웹이 거래글 작성자 전체(1000행씩) → profiles 확인. 운영 233건이라 문제 없음, 글 수만 단위가 되면 요청마다 무거움.
- 수정안: `admin_trade_withdrawn_seller_ids()` = `select distinct p.user_id from posts p where p.community_topic_id is null and not exists (select 1 from profiles pr where pr.id = p.user_id)` (서비스 키만). 지금 규모에선 서두르지 않음 — 거래글 1만 건 넘으면 적용.

## 3. 운영 데이터 정리안 (승인 대상)

| # | 대상 | 건수 | 조치 안 | 근거 |
|---|---|---|---|---|
| R-1 | **탈퇴 회원 노출 글** 「화물차」「고기」 | 2 | 관리자 숨김(사유 「판매자 탈퇴」) — 새 「탈퇴 회원 글」 탭에서 버튼으로 가능 | profiles·auth.users 없음, 판매중·노출 |
| R-2 | 운영 시험 계정·시험 제목 거래글 (q테스트1·w테스트1·테스트1·테스트3, QA·E2E·TCF·R4L·C2C 제목 등) | 83 (노출 자격 2: 「[QA-FULL-1028] 판매 흐름 1」「팝니다 · Toyota Vios」) | 백업 표 → 관리자 삭제(앱·목록에서 사라짐, 복구 가능). 거래 채팅·후기·신고는 남김 | 12-02 조회 목록(시험 계정 4 · 제목 패턴) |
| R-3 | 탈퇴 회원 숨김 글 | 6 | 그대로(이미 숨김) | — |

- 순서: ① 목록 CSV·백업 표(`archive.data_backups` 규칙, 1년) ② Owner 확인 ③ 적용 ④ 열 단위 대조 보고. 운영 시험 저장 규칙 8번 준수.

## 4. 알려진 작은 한계 (이번 PR 에 둔 것)

| 내용 | 이유 |
|---|---|
| 대시보드 「처리할 거래 신고」 = 거래글+회원 합계, 링크는 숫자가 있는 한 탭 | 카드 안 안내 줄에 「거래글 N · 회원 M」 표시. 거래 신고 화면에 「거래글+회원」 탭이 없음(시안대로 3탭) |
| 거래 내역 판매자·구매자 이름 거름은 이름 맞는 회원 최대 100명 | 넘으면 화면 안내. 조회 전용 뷰는 DB 변경 |

## 5. 승인 요청 묶음 (권장 순서)

1. R-1 (탈퇴 회원 노출 글 2건 숨김) — 고객에게 지금 보이는 문제, 버튼 2번.
2. D-1 + 데이터 보정 1건 — 판매 단계 정정 기록·구매자 칸.
3. D-3 — 채팅 신고 범위.
4. D-2 — 관리자 수정 칸 확장.
5. D-4 — 후기 숨김 보존.
6. R-2 — 시험 글 정리(백업 후).
7. D-5 — 규모 커질 때.

## 6. 추가 감사 2차 — 남은 결함 (2026-12-02 21:2x PHT · Owner 「남은 결함 추가 감사해서 진행」)

- 앞 단계: #788·#792 운영(77bee2b) · DB D-1~D-3 적용 · 운영 화면 확인(21:07 PHT, Master, 1440 폭).
- 근거: 운영 DB 읽기 전용 조회(21:1x~21:3x PHT) · main 코드 · 제품 단일 정의(칸 구성·지역 표)를 그대로 돌린 시험.
- **제 잘못 먼저**: 앞 보고에서 「추가 감사 문서 커밋은 main 에 없다」고 했으나 #792 에 함께 병합돼 있었다(main `cd9c4a211`·`899438ee0`). 정정한다.

| # | 남은 항목 | 판정 | 증거 | 조치 (이 PR) |
|---|---|---|---|---|
| F1 | 판매 단계 정정·판매 취소·강제 완료의 동시 수정 보호가 「요청 안에서 읽은 값」까지만 | **결함** | `status/route.ts`·`trade-override/route.ts` 가 화면 시각을 받지 않음 · 판매 취소·숨김 경로는 `p_expected_updated_at: null` | 화면이 연 때의 `updated_at` 을 보내고 서버가 그 값으로 DB 함수 호출(없으면 예전처럼 읽은 값). 다르면 409 |
| F2 | 대시보드 「처리할 거래 신고」·「접수된 신고」·「처리한 신고」에 **거래 채팅 신고가 빠짐**, 카드 링크는 한 탭만 | **결함** | 거래 신고 화면은 3탭(거래글·회원·거래 채팅)인데 카드는 `reports` 2범위만 셈(`trade-metrics.ts`). 운영 거래 채팅 신고 1건(처리됨) — 지금 대기 0이라 숫자는 우연히 같음 | 마켓 대시보드: 거래 채팅 신고를 채팅 신고 큐 RPC(domain=trade, 화면과 같은 조건)로 세어 세 카드 합계에 더함. 카드 안내 줄을 3탭 각각의 링크로(카드 전체 링크 없음). 메인 대시보드 지표는 「숫자 = 링크 목록」 계약 시험이 묶고 있어 거래글+회원 그대로 둠(아래 한계) |
| F3 | 거래 내역 판매자·구매자 이름 거름이 전체 회원 중 100명까지 | **결함(규모 한계)** | 운영 회원 155명 · 거래 참여 46명 — 「a」처럼 넓은 검색이면 100명에서 잘려 결과가 빠질 수 있음 | 후보를 「그 역할로 거래 채팅에 나온 회원」으로 좁힌 뒤 이름 확인(200명씩). 결과가 150명(조회 주소 길이 한도)을 넘을 때만 안내 |
| F4 | 일자리 조건부 칸·거래 희망 장소를 관리자가 못 고침 | **결함** | 운영 일자리 글 11건이 `hire_gender`·`hire_age_note`·`seeker_visa`·`seek_time_slots` 등 조건부 키를 가짐(칸 정의에 없어 수정 칸 없음). 거래 희망 장소는 128건 | 수정 시트 「그 밖의 저장 정보」: 값 보기 + 지우기(되돌리기 가능). 서버는 이 키들에 지우기(null)만 받음. 이름은 고객 일자리 상세와 같은 문구, 영어 키 이름 노출 없음 |
| F5 | 지역·동네·시·군을 따로 골라 서로 안 맞게 저장 가능 | **결함** | 운영 222건 중 표로 계산되는 216건은 모두 일치(나머지 6건은 옛 자유 입력 「Metro Manila」·「ncr」, 모두 숨김) — 관리자 수정만 어긋날 수 있음 | 동네를 고르면 시·군 자동 맞춤(앱 목록 지역 계산과 같은 표). 안 맞으면 화면 경고·저장 막음, 서버도 400 `location_mismatch`. 표에 없는 옛 자유 입력은 그대로 허용 |
| F6 | 운영 기록에 「기타」로 보이는 조치 | **결함** | 운영 기록 조회: `trade_post.sale_stage_inquiry` 1 · 예전 API `post.*` 16건(모두 거래글) · `transaction_review.delete_by_trade_revert` 이름 없음 | 9종 이름 추가(판매 단계 정정 3 · 예전 숨김/해제/판매완료/판매중/예약 · 되돌리기 후기 삭제) |
| D-4 | 후기 숨김 보존(인덱스 교체) | **적용 안 함 (권장 결정)** | 운영 후기 30건 · 숨김 0 · 거래 되돌리기 0회. 숨김으로 바꾸면 후기를 읽는 웹 14곳 + DB 함수·뷰 2곳 모두에 숨김 거름이 필요(하나라도 빠지면 숨긴 후기가 평판에 남음) | 지금 방식(원본 전체를 운영 기록 before_json 에 남긴 뒤 삭제) 유지. F6 으로 운영 기록에서 이름·원본을 볼 수 있음. 설계(숨김)와 다른 점은 §1 에 이미 보고 |
| D-5 | 탈퇴 회원 판정 DB 함수 | **적용 안 함 (권장 결정)** | 거래글 233건 — 판정 읽기 2번(1000행 페이지 1번 + profiles 1번) | 거래글 1만 건을 넘으면 적용. 지금은 결함 아님 |

- 운영 DB 변경: **없음** (모두 웹). 데이터 변경: 없음.
- 알려진 한계: 거래 채팅 신고 목록(채팅 신고 큐)에는 기간 거름이 없어, 기간 카드의 「거래 채팅 N」 링크는 전체 기간 목록을 연다(링크 문구에 「목록은 전체 기간」 표시). 메인 대시보드 「거래 신고 대기」는 거래글+회원만 센다(링크 목록과 같은 함수로 묶인 계약). 마켓 대시보드 「처리할 거래 신고」는 거래 채팅까지 더하므로 두 숫자가 다를 수 있다 — 메인 대시보드 지표 계약을 바꾸는 것은 이 작업 범위 밖이라 보고만 한다.
- 독립 재감사(1회): 확정 결함 0. 의심 5건 중 4건 반영(메인 대시보드 숫자·링크 → 위처럼 계약 유지 · 지역만 바꿀 때 시·군 소속 검사 · 이름 확인 묶음 150 · 시각 형식 오류 400), 1건(되돌리기 이력의 일자리 판정은 칸 이름만 영향) 그대로.
