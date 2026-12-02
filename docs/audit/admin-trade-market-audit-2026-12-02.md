# 어드민 마켓 전체 감사 · 수정 설계 (2026-12-02)

- 지시 (Owner 원문 요약): `/admin/trade` 마켓 부분을 정확히 감사해 메뉴의 분산·중복·오류와 페이지별 결함을 찾는다. 마켓 관련 모든 것(판매·구매·신고·환불)을 한눈에 보고, 세부까지 수정·삭제·상세 관리할 수 있어야 한다. 광고·신고·정산처럼 DIBAY 공통인 것도 마켓에서 정확히 분리해 관리할 수 있어야 한다. 결함과 시안까지 보고하고, UI·UX·CTA 는 SSOT 로 맞추며, 배포 규정을 지킨다.
- 이번 단계: **감사·설계·시안 보고만**. 코드 수정·병합·운영 DB 변경은 하지 않음. 구현은 Owner 「구현」 지시 뒤 PR 1개로 진행.
- 기준: 코드 = `origin/main` a91950a2e. 운영 화면 = `https://samarket.vercel.app/admin/trade`, 메인관리자(Master) 로그인 상태, 데스크톱 폭, 2026-12-02 13:13 PHT. 운영 DB = 읽기 전용 조회(`begin read only … rollback`), 13:20~13:40 PHT.
- 계약: 승인 설계 `docs/admin/dibay-admin-trade-audit-design.md` §B-2·§C-4~C-7, 광고 설계 v4(2026-12-01, 상위노출·충전은 광고·배너 한 곳), Owner 「원래 메뉴 한 곳만」(2026-12-01, 메모 admin-system-platform-ia).
- 운영 사이트 열기: 1회 (상한 10회). 예상 운영 Supabase 요청 약 195건 이하.

---

## 1. 지금 마켓 메뉴 (운영 = main 같음)

운영 화면 사이드바: 9묶음 — 운영 현황 · 신고·제재 · 게시물 · 거래 채팅 · 회원 · 포인트·충전 · 문의 · 운영 설정 · 기록 (`components/admin/admin-menu.ts:783-910`).

| 묶음 | 메뉴 | 주소 | 데이터 |
|---|---|---|---|
| 운영 현황 | 마켓 대시보드 | `/admin/trade` | `/api/admin/trade/overview` |
| 신고·제재 | 거래 신고 | `/admin/trade/reports` | `reports` (전체) |
| | 거래 활동 제한 | `/admin/trade/restrictions` | `sanctions scope=trade` |
| | 이의신청 | `/admin/trade/support?type=appeal` | `support_cases` 거래 거름 |
| 게시물 | 거래 게시물 | `/admin/posts-management` | `posts` |
| | 거래 후기 | `/admin/reviews` | `transaction_reviews` |
| 거래 채팅 | 거래 채팅방 | `/admin/chats/trade` | 메신저 방 type=trade |
| | 거래 진행·완료 | `/admin/trade-flow` | `product_chats`·`transaction_reviews`·`reputation_logs` |
| | 거래 채팅 신고 | `/admin/chats/reported?domain=trade` | 공용 채팅 신고 큐 |
| 회원 | 판매자·구매자 | `/admin/trade/members` | RPC `admin_trade_members` |
| 포인트·충전 | 포인트 | `/admin/trade/points` | 포인트 원장 domain=trade |
| 문의 | 거래 문의 | `/admin/trade/support` | `support_cases` 거래 거름 |
| 운영 설정 | 주제·카테고리 | `/admin/menus/trade` | `categories` |
| | 거래 설정 | `/admin/trade/settings` | `admin_settings`·`ops_trade_policy`·`app_settings` |
| | 지역 현황 | `/admin/trade/regions` | RPC `admin_trade_region_stats` |
| | 진열 | `/admin/trade/showcase` | `trade_showcase_items` |
| 기록 | 운영 기록 | `/admin/trade/audit` | `audit_logs` 거래 대상 |

넘김 주소(메뉴 없음, 정상): `/admin/products`→게시물 · `/admin/products/[id]`=게시물 상세 · `/admin/reports?domain=trade`→거래 신고 · `/admin/users?from=trade`→판매자·구매자 · `/admin/categories`·`/admin/trade/feed-topics`→주제·카테고리 · `/admin/favorites`→운영 기록 찜 탭 · `/admin/chats/trade-complete`→거래 진행 완료 탭 · `/admin/trade/promotions`·`/admin/trade-ad-policies`·`/admin/trade/point-charges`·`/admin/trade-post-ads`→광고 콘솔.

## 2. 운영 데이터 (판단 근거, 운영 DB 13:20~13:40 PHT)

| 항목 | 값 |
|---|---|
| 거래글 전체 (`community_topic_id is null`) | 233 = 관리자 숨김 202 (유형 값 빈 옛 글 145 + trade 57) · 관리자 삭제 9 · 판매자 숨김 5 · 판매자 삭제 11 · 노출 판매중 7 · 노출 판매완료 2 (관리자 삭제·판매자 삭제 겹침 3) |
| 판매 단계 `seller_listing_state` | inquiry 158 · completed 75 |
| 거래 채팅 `product_chats.trade_flow_status` | chatting 341 · archived 83 · buyer_confirmed 35 · review_completed 30 · **dispute 1 (2026-08-04 부터 그대로)** |
| 판매자 완료 처리 있음 | 66 |
| 구매자 기록된 글 (`sold_buyer_id`) | 67 |
| 신고 `reports` | product 7 · user 2 · **feed_ad 1** · chat_room 1 (전부 rejected) |
| 거래 후기 | 30 (관리자 숨김 0, 이의 0) |
| 거래 제한 `sanctions scope=trade` | 0 |
| 찜 | 34 |
| 최근 7일 새 거래 채팅 | `product_chats` 3 = `chat_rooms item_trade` 3 (일치) |

## 3. 메뉴 판정 — 분산·중복·누락 (항목별 분류·근거)

분류: **중복**(같은 데이터를 다른 메뉴가 또 보여 줌) · **공통**(DIBAY 여러 영역이 같이 쓰는 것, 한 곳에서 관리하고 마켓은 거른 보기) · **누락**(계약·지시에 있는데 화면 없음) · **분산**(한 일을 하려면 여러 메뉴를 돌아야 함).

| # | 분류 | 내용 | 근거 | 수정안 |
|---|---|---|---|---|
| M-1 | 중복 | 거래 채팅방 메뉴가 두 곳 — 마켓 `chat-trade` `/admin/chats/trade` 와 메신저 `chat-trade-messenger` `/admin/chats?type=trade` | `admin-menu.ts:836`·`:1125-1129`, 같은 컴포넌트 `AdminMessengerDomainRoomList`·같은 API `/api/admin/community-messenger/rooms?type=trade` | 메신저 쪽 「마켓」 메뉴 삭제. 메신저 「전체」 목록의 유형 거름(거래)은 유지. 옛 주소 `?type=trade`·`trade-legacy` 는 마켓 메뉴 matchPaths 로 옮김 |
| M-2 | 중복 | 거래 채팅 신고가 두 화면에서 처리됨 — `reports` 의 chat_room·chat_message 신고가 「거래 신고」와 「거래 채팅 신고」 둘 다에 나옴 | `app/api/admin/trade/reports/route.ts:57-66`(target_type 조건 없음), 채팅 신고 큐 SQL 이 `reports` chat_room·chat_message 를 합침(마이그레이션 20270601100000:97-101) | 「거래 신고」 한 메뉴 안에 탭 3개(게시물 · 회원 · 거래 채팅). 거래 채팅 탭 = 기존 채팅 신고 큐 `domain=trade` 그대로. 게시물·회원 탭은 `reports` 에서 chat_* 를 뺌. 메뉴 「거래 채팅 신고」 삭제(옛 주소는 거래 신고 채팅 탭으로 넘김) |
| M-3 | 중복 | 거래 후기를 두 화면에서 보여 줌 — `/admin/reviews` 와 `/admin/trade-flow` 의 후기 칸 | `AdminTradeFlowPage.tsx:447-501` | 후기는 「거래 후기」 한 곳. 거래 진행 화면의 후기 칸은 「후기 보기 →」 링크로 바꿈 |
| M-4 | 분산 | 게시물·회원·문의 상세의 채팅 링크가 메신저 메뉴 주소로 나감 → 왼쪽 메뉴가 마켓에서 메신저로 바뀜 | `TradePostDetailPage.tsx:989`, `TradeMemberDetailPage.tsx:525`, `AdminCommunitySupportPage.tsx:69` (`/admin/chats?type=trade…`) | 세 곳 모두 `/admin/chats/trade?…` (마켓 메뉴) 로 |
| M-5 | 분산 | 채팅 신고 화면의 회원 링크가 공용 `/admin/users/` 로 나감 | `lib/admin/admin-chat-links.ts:26` | `domain=trade` 일 때 `/admin/trade/members/[id]` |
| M-6 | 분산 | 「운영 기록」 메뉴가 공용 `/admin/audit-logs?target_type=post` 에서도 켜짐 — 공용 화면인데 마켓으로 보임 | `admin-menu.ts:904` | matchPaths 에서 삭제 (공용 감사는 시스템 메뉴) |
| M-7 | 누락 | **거래 내역(판매·구매) 목록이 없음** — 누가 누구에게 무엇을 팔았는지(판매자·구매자·완료 시각·후기·신고)를 한 줄로 보는 화면이 없음. 회원 상세 「구매자」 탭은 문의만 한 채팅까지 섞임 | `lib/admin-users/member-trade-tab.ts:134-136`, 운영 완료 66건 | 「거래 진행·완료」를 **「거래 내역」** 으로 바꾸고 탭: 진행 중 · 완료 · 분쟁 · 되돌림. 줄 = 글·판매자·구매자·단계·완료 시각·후기 2개·신고 수 |
| M-8 | 누락 | **분쟁 처리 자리가 없음** — 운영에 분쟁 상태 거래 1건이 4개월째 그대로인데 대시보드·목록 어디에도 「처리할 일」로 안 나옴. 거래 진행 화면은 상태 글자만 보여 줌 | 운영 `product_chats` dispute 1 (2026-08-04), `AdminTradeFlowPage.tsx:85` 표시만 | 거래 내역 「분쟁」 탭 + 대시보드 처리 대기 카드 「분쟁 거래」. 조치 = 거래 완료 확정 · 거래 되돌리기 · 구매자 문제 신고 보기 |
| M-9 | 공통 | 상위노출(홍보)·충전 승인 — 광고 설계 v4 로 광고·배너 한 곳. 마켓 메뉴에서 찾아갈 길이 없음 | `admin-menu.ts:880` 주석, 광고 메뉴 `ads-console-all` | 메뉴는 광고·배너 한 곳 유지(「한 메뉴 한 곳」). 마켓 대시보드에 **「공통 관리 — 마켓분」** 칸을 두고 거른 주소로 바로 이동: 상위노출(마켓) `/admin/advertising/ads?group=promotion&domain=trade` · 상위노출 가격 `/admin/advertising/products?tab=point` · 포인트 충전 승인 `/admin/advertising/charges?charge=point` · 공용 신고함 `/admin/reports` · 고객센터 `/admin/support` |
| M-10 | 공통 | 신고 공용함 `/admin/reports`(회원 메뉴)와 마켓 거래 신고가 같은 `reports` 를 봄 | `admin-menu.ts:509`, `AdminReportListPage.tsx:43` | 공용함 = 전체 영역 보기(공통) 유지. 마켓 거래 신고는 마켓 범위만(D-1) — 그러면 중복이 아니라 거른 보기 |
| M-11 | 공통 | 문의·이의신청 = 공용 `support_cases` 의 거래 거름 보기 | `support-case-service.ts:1236-1248` (서버 거름) | 유지 (승인 설계 §B-2) |
| M-12 | 해당 없음 | **환불** — 마켓은 회원끼리 직접 거래(C2C)라 거래 대금이 DIBAY 를 지나지 않음. 환불할 돈은 상위노출 포인트 환급뿐이고, 그것은 광고 콘솔에 있음 | grep: 마켓 어드민의 refund 는 상위노출 환급뿐 | 대시보드 「공통 관리 — 마켓분」에 「상위노출 환급」 숫자·링크. 거래 대금 문제는 「분쟁」(M-8)으로 처리 |
| M-13 | 공통 | 정산 — 마켓에는 DIBAY 가 받는 거래 수수료가 없음(정산 대상 없음). 마켓에서 생기는 돈은 상위노출 포인트뿐 | 매장 정산 SSOT 는 매장 전용 | 마켓 정산 메뉴 만들지 않음. 포인트는 마켓 포인트 화면(D-17 로 마켓분만) |

메뉴 수: 지금 17 → 수정안 16 (거래 채팅 신고 메뉴가 거래 신고 탭으로 들어감). 메신저 메뉴 1개 삭제(M-1).

## 4. 페이지별 결함 (전부 코드·운영 DB 로 확인)

등급: 상 = 관리자가 잘못 처리하게 만드는 것 · 중 = 숫자·화면이 실제와 다름 · 하 = 모양·문구·정리.

### 4-1. 마켓 대시보드 `/admin/trade`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| D-1 | 상 | 「처리할 신고」「접수된 신고」「처리한 신고」가 마켓 밖 신고(광고 feed_ad 등)까지 셈 | `trade-metrics.ts:200-201`, 운영 `reports` 에 feed_ad 1건 | 마켓 범위 조건(계약 §C-4: product·post + 거래 채팅방·거래 회원 신고)을 숫자·목록 모두에 같은 함수로 |
| D-2 | 중 | 「거래완료 2」는 앱에 보이는 판매완료 글만 셈. 실제 판매완료 글은 75, 판매자 완료 처리 66 — 이름만 보면 거래가 2건뿐인 것으로 읽힘 | 운영 DB §2, 탭 정의 `trade-posts-query.ts:160-162`(숨김 제외) | 「현재 상태」 카드 이름을 「노출 중 판매완료」로, 「거래 내역 완료」 카드(66)를 따로 둠 |
| D-3 | 중 | 「진행 중인 거래 제한」은 거래 제한만 세는데 누르면 경고까지 보이는 목록이 열림 | `trade-metrics.ts:172-173`, 목록 기본 kind="" | 링크에 `kind=trade_restriction` |
| D-4 | 중 | 기간 카드 숫자와 링크 목록의 기간 기준이 다름: 신고 처리(resolved_at↔created_at), 거래 완료(seller_completed_at↔기간 없음), 상위노출 시작·종료(start_at·ended_at↔created_at), 문의(기간 없음) | `TradeDashboardPage.tsx:265-309`, promotions route:54 | 링크에 같은 기준(`dateField=`)을 넘기고 받는 목록이 그 기준으로 거름. 거래 완료 → 거래 내역 완료 탭 |
| D-5 | 중 | 「상위노출 사용 포인트」「환급 포인트」 두 카드가 같은 링크(구분 없음) | `:301`·`:307` | `type=promotion_use` / `type=promotion_refund` 로 나눔 |
| D-6 | 중 | 분쟁 거래가 「처리 대기」에 없음 | M-8 | 카드 추가 |
| D-7 | 하 | 「관리자 삭제 9」「판매자 삭제 11」에 같은 글 3건이 겹쳐 카드 합이 전체보다 큼 — 설명 없음 | 운영 DB §2 | 「겹칠 수 있음」 안내 한 줄 |
| D-8 | 하 | 「시작된 거래 채팅」만 링크가 없음 | `:286` | 거래 내역 진행 중 탭으로 |
| D-9 | 하 | 상위노출 카드 4개가 옛 주소 `/admin/trade/promotions` 를 거쳐 광고 콘솔로 넘어가 왼쪽 메뉴가 바뀜(설명 없음) | `:229`·`:237`·`:253`·`:290` | 「공통 관리 — 마켓분」 칸으로 모으고 새 주소로 바로 연결, 「광고·배너에서 열림」 표시 |

### 4-2. 거래 신고 `/admin/trade/reports`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| R-1 | 상 | 마켓 거름이 없어 광고·일반 회원·채팅 신고가 섞임 — 승인 설계 §C-4 위반 | `route.ts:57-66` | D-1 과 같은 범위 함수 |
| R-2 | 중 | 대상 유형 거름 선택지에 chat_message·comment 가 없음(API 는 받음) | `TradeReportsPage.tsx:93-98` | M-2 탭 구조로 정리(게시물·회원·거래 채팅) |
| R-3 | 중 | 채팅 신고 줄을 열어도 채팅방 링크가 없음 | 컴포넌트에 `room_id` 사용 없음 | 거래 채팅 탭은 채팅 신고 큐 그대로(방 링크 있음) |
| R-4 | 하 | 「반려」 탭 이름을 상위노출 문구 키로 씀 | `:83`·`:192` `admin_trade_promo_st_rejected` | 신고 전용 키 |
| R-5 | 하 | `/admin/reports?domain=trade` 로 들어오면 다른 거름 값이 모두 빠짐 | `app/admin/reports/page.tsx:13` | 넘길 때 쿼리 유지 |

### 4-3. 거래 활동 제한 `/admin/trade/restrictions`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| S-1 | 중 | 경고는 끝나는 날이 없어 해제하지 않으면 영원히 「진행 중」 | 마이그레이션 20270522120300:75-89 | 「진행 중」 탭은 거래 제한만, 경고는 「경고 기록」 탭으로 분리(DB 변경 없음) |
| S-2 | 중 | 다른 화면이 거는 `?status=all` 을 무시하고 「진행 중」으로 열림 | `TradeRestrictionsPage.tsx:407`, 문의 화면 :68 | 화면이 `status`·`tab` 둘 다 받음 |

### 4-4. 이의신청·거래 문의 `/admin/trade/support`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| Q-1 | 중 | 답변·배정·종결을 이 화면에서 못 하고 공용 상담 화면 `/admin/support/{id}` 로 나감(메뉴 바뀜) | `AdminCommunitySupportPage.tsx:197` | 같은 상담 상세를 오른쪽 시트로 열기(공용 컴포넌트 재사용, 저장 경로 동일) |
| Q-2 | 하 | 상태 탭에 건수가 없음, 기간 거름 없음(`showPeriod={false}`) | `:147` | 다른 마켓 목록과 같게 건수·기간 |
| Q-3 | 하 | 대시보드에 이의신청 카드 없음 | 대시보드 코드 | 처리 대기 카드에 「답변 대기 이의신청」 |

### 4-5. 거래 게시물 `/admin/posts-management` · 상세 `/admin/products/[id]`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| P-1 | 상 | 판매 단계 정정·판매 취소·강제 완료는 옛 API 가 `posts` 를 먼저 고치고 기록을 따로 씀 — 기록 실패해도 변경은 남음(경고만) | `app/api/admin/posts/[postId]/status/route.ts:170→179`, `trade-override/route.ts:77→103·180→202` | 숨김·수정처럼 DB 함수 한 번(같은 트랜잭션에서 기록) — **DB 함수 추가 필요(운영 DB 적용 승인 대상)** |
| P-2 | 중 | 상세에 「후기」 탭이 없고, 후기 화면에서도 게시물 상세로 가는 링크가 없음 | 상세 탭 :159, `components/admin/reviews` | 상세 탭에 「후기」, 후기 줄에 「게시물」 링크 |
| P-3 | 중 | 상세 「채팅방」 탭 줄에 방 상세 링크가 없고, 옛 `chat_rooms` 표를 읽음 | 상세 :997-1006 | 줄마다 `/admin/chats/[id]`, 출처를 `product_chats`(거래 내역과 같은 표)로 |
| P-4 | 하 | 「채팅에서 보기」가 메신저 메뉴 주소 | M-4 | 마켓 주소로 |

### 4-6. 거래 후기 `/admin/reviews`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| V-1 | 상 | **후기 숨김이 화면에 반영되지 않음.** 코드는 「운영 DB 에 숨김 칸이 없다」며 `is_hidden_by_admin` 을 읽지 않지만, **운영 DB 에는 그 칸이 있음**(13:22 PHT `information_schema.columns` 확인). 숨겨도 늘 「노출」, 「복구」 버튼 안 나옴 | `admin-transaction-reviews-list.ts:24-26`, `map-transaction-review-to-admin.ts:66`, `AdminReviewActionPanel.tsx:61` | SELECT 에 칸 추가, 상태·버튼을 칸 값으로 |
| V-2 | 상 | 「숨김」「신고」 거름과 평점 2·4 거름은 조회 없이 늘 0건 | `admin-transaction-reviews-list.ts:57-58` | 실제 조건으로 조회(숨김 = 칸 값, 신고 = `reports` 대상) / 평점 선택지는 실제 저장 값(좋음·보통·별로)에 맞게 바꿈 |
| V-3 | 중 | 숨김 API 가 「칸 없음」 오류를 삼키고 성공을 돌려줌 | `transaction-reviews/[id]/action/route.ts:81-89` | 오류는 실패로 돌려줌 |
| V-4 | 중 | 상세 「조치 이력」이 늘 빈 목록, 「DB 연동 후 제공」 문구가 그대로 보임(API 는 `audit_logs` 에 기록함) | `AdminReviewDetailPage.tsx:151-152`, `admin-misc.ts:612` | `audit_logs` 에서 읽어 보여 줌, 문구 삭제 |
| V-5 | 중 | 「채팅 열기」가 사용자 앱 메신저를 새 창으로 엶(관리자 화면 아님) | `AdminReviewTable.tsx:80`, `AdminReviewDetailPage.tsx:114` | `/admin/chats/[id]` |
| V-6 | 하 | 서비스 키가 없으면 익명 키로 조회 | `transaction-reviews/route.ts:41-47` | 익명 대체 삭제(서비스 키 없으면 실패) |

### 4-7. 거래 채팅방 `/admin/chats/trade` · 거래 진행·완료 `/admin/trade-flow`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| F-1 | 상 | 「거래 되돌리기」가 그 거래의 후기를 **영구 삭제**(복구 불가) | `trade-flow/revert/route.ts:152` | 삭제 대신 숨김(`is_hidden_by_admin=true`, 사유 기록) |
| F-2 | 중 | 거래 내역·분쟁 없음 | M-7·M-8 | 화면 개편 |
| F-3 | 하 | 화면 틀이 다른 마켓 화면과 다름(trade-console `TabStrip`·`SectionHeader`) | 컴포넌트 | 마켓 목록 틀(`CommunityListShell`)로 |

### 4-8. 거래 채팅 신고 `/admin/chats/reported?domain=trade`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| C-1 | 중 | `reports` 원천 채팅 신고는 방 유형으로 다시 거르지 않음 — 거래 외 방 신고가 섞일 수 있음 | `model.ts:251`, SQL:97-101 (현재 운영 chat_room 신고 1건) | 거래 방만 거름 (DB 함수 조건 추가 — **운영 DB 적용 승인 대상**) |
| C-2 | 하 | 회원 링크가 공용 회원 화면, 화면 틀이 다름(직접 만든 select·밑줄 링크) | `admin-chat-links.ts:26`, 화면 :359·:367 | M-5 + 마켓 목록 틀 |

### 4-9. 판매자·구매자 `/admin/trade/members/[userId]`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| U-1 | 중 | 「상위노출 전체 보기」 링크에서 회원 거름이 빠짐 — 마켓 상위노출 전체가 열림 | `TradeMemberDetailPage.tsx:736` → `legacy-redirects.ts:73-88` 이 `userId` 를 안 옮김 | 새 주소 `…&advertiser=<userId>` 로 바로 |
| U-2 | 중 | 한 화면에 없는 것: 이 회원이 **한** 신고(API 는 `reporterId` 지원), **후기**, **문의**(설계 §C-6 에 있음), **구매 완료만** 거른 목록 | `reports/route.ts:45,70`, 설계 문서 317행, `member-trade-tab.ts:134` | 탭 추가: 한 신고 · 받은 후기/쓴 후기 · 문의 · 구매(완료) |
| U-3 | 중 | 포인트 지급·회수를 상세에서 못 함(링크만) | 상세 | 포인트 탭에 지급·회수 버튼(기존 `/api/admin/trade/points/adjust` 재사용) |
| U-4 | 하 | 「사용 불가」 배지가 영어 관리자에게도 한국어 | `:154,268,273,301,817` `<AdminUnavailableChip ko />` | 언어 따라감 |

### 4-10. 포인트 `/admin/trade/points`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| T-1 | 중 | 관리자 지급·회수(`admin_manual`)는 영역 구분이 없어 커뮤니티 것도 마켓 원장에 섞임 | `points/route.ts:52` | 마켓 화면에서 지급할 때 사유에 영역(`domain=trade`) 기록, 목록은 그것만. 과거 기록은 「영역 없음」 탭으로 분리 |

### 4-11. 거래 설정 `/admin/trade/settings`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| G-1 | 상 | 「거래 채팅 사용」을 꺼도 서버는 채팅 시작을 막지 않음(앱 버튼만 숨김) | `lib/trade/item-trade-chat-start-core.ts` 에 `chatEnabled` 읽기 0건 | 서버 채팅 시작에서 같은 값 확인 |
| G-2 | 하 | 저장 버튼이 3개, 글자 셋이 다름(`common_save`·`admin_settings_trade_save`·`adminCta("save")`) | `AdminTradeSettingsPage.tsx:275`, `OpsTradePolicyPanel`, `AdminTradeAppSettingsCard.tsx:63-68` | 매장 어드민 셸처럼 섹션 카드 + 아래 저장/취소 하나 |

### 4-12. 운영 기록 `/admin/trade/audit`

| # | 등급 | 결함 | 근거 | 수정안 |
|---|---|---|---|---|
| A-1 | 중 | 진열 변경(`trade_showcase_item`)과 설정 화면의 앱 값(`app_settings`) 변경이 마켓 운영 기록에 안 나옴 | `showcase/route.ts:58`, `app-settings/route.ts:133`, `trade-metrics.ts:22-33` | 대상 목록에 진열 추가, 앱 값은 마켓 키만 거름 |

### 4-13. 정리할 코드

| # | 등급 | 내용 | 근거 | 수정안 |
|---|---|---|---|---|
| X-1 | 하 | 쓰지 않는 화면 코드: `TradePromotionsPage.tsx`, `AdminCommunityPointChargesPage.tsx` (페이지가 import 안 함, 시험만 import) | grep | 시험과 함께 삭제 |
| X-2 | 하 | `/admin/trade-post-ads` 가 두 번 넘김 | `app/admin/trade-post-ads/page.tsx:5` | 광고 콘솔로 한 번에 |

결함 합계: 상 7 · 중 22 · 하 15 = 44건 (메뉴 판정 M-1~M-13 별도).

## 5. 수정 후 메뉴 (시안 = `admin-trade-market-mockup-2026-12-02.html`)

| 묶음 | 메뉴 | 주소 | 바뀌는 점 |
|---|---|---|---|
| 운영 현황 | 마켓 대시보드 | `/admin/trade` | 처리 대기에 분쟁·이의신청, 숫자=목록, 「공통 관리 — 마켓분」 칸 |
| 거래 | 거래 게시물 | `/admin/posts-management` | (묶음 이름 게시물→거래) |
| | 거래 내역 | `/admin/trade-flow` | 이름 변경, 탭 진행 중·완료·분쟁·되돌림 |
| | 거래 후기 | `/admin/reviews` | 숨김·거름 실제 동작 |
| 거래 채팅 | 거래 채팅방 | `/admin/chats/trade` | 마켓에만 |
| 신고·제재 | 거래 신고 | `/admin/trade/reports` | 탭 게시물·회원·거래 채팅, 마켓 범위만 |
| | 거래 활동 제한 | `/admin/trade/restrictions` | 진행 중(제한)·경고 기록·만료·해제 |
| | 이의신청 | `/admin/trade/support?type=appeal` | 상세 시트 |
| 회원 | 판매자·구매자 | `/admin/trade/members` | 상세 탭 추가 |
| 포인트 | 마켓 포인트 | `/admin/trade/points` | 마켓분만 |
| 문의 | 거래 문의 | `/admin/trade/support` | 상세 시트·건수·기간 |
| 운영 설정 | 주제·카테고리 · 거래 설정 · 지역 현황 · 진열 | 그대로 | 설정 저장 하나 |
| 기록 | 운영 기록 | `/admin/trade/audit` | 진열·앱 값 포함 |

순서 근거: 처리 순서(보고 → 거래 대상 → 대화 → 신고 → 사람 → 돈 → 문의 → 설정 → 기록). 승인 설계 §B-2 의 순서(신고·제재가 둘째)와 다름 → **충돌 보고**: Owner 이번 지시 「판매·구매… 한눈에」에 맞춰 거래를 둘째로 올린 것을 권장안으로 냄. 승인 설계 순서를 유지해도 나머지 수정은 같음.

## 6. UI·UX·CTA 단일 기준 (마켓 전 화면)

- 목록 틀: `CommunityListShell` 하나(제목 · 설명 한 줄 · 탭(건수) · 거름 줄 · 표 · 페이지 이동). 거래 내역·채팅 신고·후기 상세도 같은 틀.
- 줄 누르면 상세(오른쪽 시트 또는 상세 화면). 상세 위쪽 = 상태 배지 + 주요 조치 버튼, 아래 = 탭.
- 버튼 이름(`adminCta`): 저장 · 취소 · 숨김 · 숨김 해제 · 삭제 · 삭제 취소 · 반려 · 경고 · 거래 제한 · 해제 · 완료 확정 · 거래 되돌리기. 위험 조치(삭제·되돌리기·제한)는 빨간 테두리 + 사유 입력 필수 + 확인 창.
- 마켓 화면의 모든 링크는 마켓 메뉴 안 주소로. 공통 화면으로 나가는 링크는 「광고·배너에서 열림」처럼 어디로 가는지 표시.
- 반경 4px(`rounded-ui-rect`), `--sam-*` 토큰, 화면 문구는 `t("key")` (ko·en 동시).

## 7. 구현 계획 (Owner 「구현」 뒤, PR 1개)

| 단계 | 파일 | 영향 화면·호출처 | 같은 단계에서 함께 처리 |
|---|---|---|---|
| 1 메뉴 | `components/admin/admin-menu.ts`, i18n 카탈로그 | 사이드바·메뉴 시험(`admin-trade-*-contract.test.ts`) | 옛 주소 matchPaths 이동, 시험 갱신 |
| 2 신고 범위 | `lib/admin/trade-admin/trade-report-scope.ts`(새), reports route, trade-metrics | 대시보드·거래 신고·회원 상세 신고 탭 | 채팅 탭 = 채팅 신고 큐 임베드 |
| 3 후기 | reviews list/map/action/detail | 후기 목록·상세·게시물 상세 후기 탭 | 운영 칸 존재 확인됨 → DB 변경 없음 |
| 4 거래 내역·분쟁 | `AdminTradeFlowPage`, `/api/admin/trade-flow` | 대시보드 카드·회원 상세 구매 탭 | 되돌리기 = 후기 숨김 |
| 5 링크·상세 | 게시물·회원·문의·채팅 신고 상세 | 각 상세 | 문의 상세 시트 |
| 6 설정·기록·포인트 | settings, chat start core, audit targets, points | 앱 채팅 시작 서버 | — |
| 7 정리 | 미사용 화면·시험 삭제, 넘김 한 번 | — | — |
| DB (별도 승인) | P-1 판매 단계 DB 함수, C-1 채팅 신고 큐 방 유형 조건 | — | 승인 전에는 1~7 만, 화면이 깨지지 않게 기존 경로 유지 |

검증: `typecheck:build` · 관련 vitest · eslint · `check:i18n-quality` · `verify:routes` 1회, 운영 반영 뒤 Master 데스크톱 + 휴대폰 폭(375)·태블릿(768)으로 메뉴·숫자=목록·숨김 동작 확인. 배포 구분 = 웹만(앱 재시작).
