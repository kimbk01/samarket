# telRING 어드민 최종 감사 · 수정 설계안 (2026-12-02)

- 지시: Owner 「최종적인 부분을 감사하고, 오류·중복·누락·호출 과다·누수·병목 부분을 전체적으로 최종 감사 + 위 결함과 함께 설계 수정안을 최종 보고」 (2026-12-02 22:4x PHT)
- 대상: PR #789(구현)·#796(글 메시지 제한)·#798(화면 결함 2건) 변경 84개 파일, 운영 버전 e29cffc
- 방법: 코드 감사 3갈래(오류·누락 / 호출·병목·누수 / 중복·단일 원본) 병렬 + 주요 결함 작업자 직접 코드 재확인 + 운영 DB 읽기 전용 조회(표 크기·색인·실시간 전송 표·실제 건수)
- 하지 않은 것: 코드 수정·DB 변경·운영 사이트 열기(승인 12회 모두 사용). 호출 수는 **코드를 따라 센 값**이며 운영 실측이 아님.

운영 DB 사실(12-02 22:5x PHT 조회): 방 1,642(1:1 248·배달 주문 823·거래 447·공개 그룹 8·비공개 그룹 116, chat_domain 빈 방 0) · 참여자 3,015(그룹 최대 10명) · 통화 세션 7,432 · audit_logs 47,072 · 옛 거래 채팅 product_chats 490/chat_rooms 491/메시지 361 · store_orders 0 · 유효한 채팅 이용 제한 0 · 삭제된 방 6(대기 참여 요청 0) · 실시간 전송 표 = rooms·participants·messages·call_sessions·call_session_participants (audit_logs·reports·sanctions 없음).

---

## 1. 결함 목록

등급: 높음 = 관리자가 잘못 판단·처리하게 만듦 / 중간 = 특정 상황에서 틀림·실패 / 낮음 = 드묾·표시·정리.

### 가. 오류·누락 (정확성)

| # | 등급 | 결함 | 근거 (파일:줄) | 실패 장면 |
|---|---|---|---|---|
| A1 | 높음 | 방 상세 「운영 열람·조치 기록」에 조치가 하나도 안 나옴 (**의심 사항 c 확정**) | 조회 `group-room-ghost-service.ts:143-145` 가 입장·나감·본문 열람 3종만 읽음. 방 조치(`admin-chat-moderation-cas.ts:104-106`, `admin-room-manage.ts:116-226`)는 action 이 달라 빠지고, 채팅 이용 제한은 대상이 회원(`admin-chat-ban.ts:62-66`, 운영 기록 `target_type=member` 확인) | 방 정지·제한 직후에도 「기록이 없습니다」. 조치 사유는 audit_logs 에만 남으므로 방 상세 어디에서도 사유를 볼 수 없음. #789 에서 제목만 바꾸고 조회를 안 바꾼 제 누락 |
| A2 | 중간 | 「대화 가능/막힘」 표시가 앱 판정과 다름 — 거래 방 한쪽만 나간 경우 | `admin-room-send-state.ts:44` (한쪽만 나가도 방 전체 막힘) ↔ 앱 `assert-messenger-room-send-allowed.ts:174-176`·RPC (사람별) | 구매자만 나간 방에서 판매자는 보내는데 어드민은 「막힘」 |
| A3 | 중간 | 회원별로 막힌 사정이 안 보임 | 참여자 줄은 채팅 이용 제한만 표시(`DetailPage.tsx:500-507`). 거래 채팅 제한·1:1 상대 차단·그룹 강퇴 미표시 | 거래 제한 받은 구매자가 못 보내는데 상세는 「대화 가능」 |
| A4 | 중간 | 신고 처리 시트가 권한 없는 관리자에게도 「채팅 이용 제한」을 보여 주고, 고르면 처리 전체 403 | 시트 `AdminChatSheets.tsx:328` 은 권한 미확인, 서버 `report-queue/action/route.ts:126-129` 는 chats 권한 요구. 방 상세 버튼도 같음(`DetailPage.tsx:319` ↔ `restrictions/route.ts:107`) | 거래 권한만 있는 관리자가 「처리 완료 + 제한」 → 처리 완료까지 실패. 설계 §6-3 「권한 없으면 숨김」 위반 |
| A5 | 중간 | 배달 주문 방 신고에서도 「채팅 이용 제한」 선택 가능, 효과 없음 | `AdminChatSheets.tsx:328` (`canBan` 이 방 종류 미확인) ↔ `chat-ban-period.ts:9-12` (주문 방 제외) | 주문 방 욕설 신고를 「제재 완료」로 처리해도 그 방에서 계속 보냄. 설계 §6-3 「배달 주문: 숨김」 위반 |
| A6 | 중간 | 그룹 정보 수정이 다른 사람이 바꾼 공지·소개를 덮어씀 | 동시 수정 검사가 방 이름만 비교(`admin-room-manage.ts:161-162`), 화면이 보낸 옛 공지를 그대로 씀(`:150-158`) | 관리자 B 가 옛 화면에서 이름만 고쳐 저장 → A·방장이 바꾼 공지가 옛 값으로, 409 없음 |
| A7 | 중간 | 방 목록 검색어를 그대로 `.or()` 문자열에 넣음 | `list-admin-rooms-paged.ts:281,289` | 검색어에 쉼표·괄호 → 서버 500 |
| A8 | 낮음 | 채팅 이용 제한이 같은 회원에게 2건 생길 수 있음 → 해제해도 계속 막힘 | 확인 뒤 넣기, 잠금 없음(`admin-chat-ban.ts:41-47`), 조회 오류면 「없음」으로 보고 넣음(`chat-ban-core.ts:43-46`), 해제는 1건만(`admin-chat-ban.ts:95-100`) | 두 관리자가 동시에 제한 |
| A9 | 낮음 | 제재 묶음 일부 실패 시 반쪽 처리 | 신고만 되돌리고 메시지 숨김·방 정지는 남음, 관리자 메모 미복원(`admin-chat-moderation-cas.ts:280,343,354-360`) | 방 정지 성공 + 제한 실패 → 신고는 「접수」로 돌아가는데 방은 정지 상태 |
| A10 | 낮음 | 어드민 방 삭제가 앱 방장 삭제와 다름 | 앱 함수는 초대 링크 끊기·대기 참여 요청 거절(`20261011150000…sql:122-137`), 어드민은 `deleted_at` 만(`admin-room-manage.ts:95-100`) | 삭제된 방 초대 링크로 들어오는 요청이 「대기」로 남음 (운영 현재 0건) |
| A11 | 낮음 | 운영 메모 저장에 동시 수정 검사 없음 | `admin-room-manage.ts:217-220` | 다른 관리자 메모를 말없이 덮어씀 |
| A12 | 낮음 | 삭제된 방에 정지·보관·읽기 전용을 서버가 막지 않음 | `admin-chat-moderation-cas.ts:66-100` (화면만 숨김) | 직접 호출 시 삭제된 방 상태가 꼬임 |
| A13 | 낮음 | 서버 오류 코드 11개에 안내 문구가 없어 영어 코드가 그대로 보임 + DB 오류 원문 노출 | 문구 없는 코드: not_group_room·room_deleted·report_has_no_message·report_has_no_room·sanctions_not_allowed·invalid_sanctions·invalid_period·invalid_source_report·bad_target·kick_failed·messenger_migration_required (`AdminChatActionSheet.tsx:121-128`). 원문: `admin-chat-ban.ts:60`, `admin-room-manage.ts:101,164,221` | 「처리 실패(kick_failed)」 같은 표시 |
| A14 | 낮음 | 채팅 이용 제한 화면 「원 신고 보기」가 그 신고가 아니라 회원 신고 전체로 감 | `AdminChatRestrictionsPage.tsx:199` | 원 신고를 찾을 수 없음 |
| A15 | 낮음 | 채팅 가이드 문구가 실제와 다름 (「그룹방 내보내기」 ↔ 비공개 그룹만) | `admin-guide-chat.ts:42` ↔ `admin-room-manage-rules.ts:22-25` | 공개 그룹에서 내보내기 버튼을 찾음 |
| A16 | 낮음 | 신고 처리 시트 안 문구 충돌 — 시트에 「채팅 이용 제한」이 있는데 아래 링크는 「회원 제재(정지·이용 제한)는 회원 상세에서」 | `AdminChatSheets.tsx:423-427`, `admin-chat-r1-pages.ts:51` | 관리자가 어디서 제한하는지 헷갈림 |
| A17 | 낮음 | 채팅 이용 제한 시트 1단계에 기간이 두 번 보임 (**의심 사항 b 확정**) | 요약 칸이 고른 기간을 「기간 \| 30일」로 그리고(`AdminChatBanSheets.tsx:33-36`) 바로 아래 선택 칸에도 「기간」(`:52-55`), 선택 칸 aria-label 도 「기간」(`AdminChatSheets.tsx:540`) | 따로 떨어진 「30일」 글자 |
| A18 | 확인 못 함 | 신고 처리 시트 「기각」 라디오 이름이 비어 보임 (**의심 사항 a**) | 코드상 3개 라디오 모두 `<label>` 이 라디오와 글자를 감싸는 같은 구조(`AdminChatSheets.tsx:389-396`) — 「기각」만 빌 이유가 코드에 없음. 자동화 도구 표시 문제일 가능성 | 운영 화면 재확인 필요(열기 승인 소진) |
| A19 | 누락 | 채팅 이용 제한 시 회원에게 알림·방 갱신 신호 없음, 입력창 사전 안내 없음 | `admin-chat-ban.ts:28-112` 에 알림·bump 없음. 앱은 보낸 뒤 실패 문구만(`messenger-room-action-error-messages.ts:121`). 설계 S9 「입력창에 제한 안내」 | 제한 회원이 글을 다 쓴 뒤 보내기에서야 막힘 (실기 12-02 21:18 PHT 확인한 동작) |

### 나. 호출 과다·병목·누수

| # | 등급 | 결함 | 근거 | 호출 수 (코드 계산) |
|---|---|---|---|---|
| B1 | 높음 | 옛 거래 채팅 기록 목록 — 방마다 메시지 건수 조회 (N+1) | `app/api/admin/chats/route.ts:80-90` (count:'exact' × 방, 25개씩 8번 차례로) | 요청 1회 ≈ **210회**. 3월부터 있던 코드지만 이번 메뉴가 그대로 씀 |
| B2 | 높음 | 거래 채팅방 목록을 열 때마다 옛 거래 채팅 전체 훑기 — 쓰는 건 숫자 1개 | `AdminMessengerDomainRoomList.tsx:193-207` → `legacy-only-trade-chats.ts:24-39,84-91` (최대 5,000행 ×2, 상한 없는 `.in` ×2, 응답에 id 배열 전체) | 거래 탭 열 때마다 6회 이상 + 큰 응답. 운영 product_chats 490건 → `.in` 주소 길이 약 18KB 로 한도 근접, 넘으면 결과가 비어 숫자가 틀림 |
| B3 | 높음 | 방 상세 요청 1회 약 20~25회 — 같은 행 반복 읽기·차례 대기·조치마다 전체 다시 받기 | 방 행 3번(`chat-admin-guards.ts:90`, `rooms/[id]/route.ts:35`, `service.ts:1117`), 미처리 신고 count+목록 따로(`route.ts:45`, `service.ts:1159`), 통화 80행+진행 중 따로(`:1153,:1165`), store_orders 3~4번, product_chats 2번, 강제 종료 감사를 전체 80건 읽고 JS 로 거름(`:1184-1203`), 조치 뒤 상세 전체 재요청(`DetailPage.tsx:271-294`) | 신고 처리 + 제재 3개 ≈ 조치 30~35 + 재요청 22 = **약 55회** |
| B4 | 중간 | 방 상세 실시간 구독 7개 중 2개는 이벤트가 오지 않는 죽은 구독, 나머지는 이벤트마다 상세 전체(~22회) 재요청 | `DetailPage.tsx:242-262`. audit_logs·reports 는 운영 실시간 전송 표에 없음(DB 확인) | 대화 중인 방을 열어 두면 메시지마다 ~22회 |
| B5 | 중간 | 통화 진행 중 탭 — 전체 플랫폼 통화 변경 구독(필터 없음) | `AdminChatCallsPage.tsx:139-147`, 통화 중 10초마다 heartbeat(`call-heartbeat-watchdog.ts:15`) | 통화 1건당 약 5초마다 목록 재요청(5~7회) |
| B6 | 중간 | 대시보드 `/admin/messenger` 서버 1회 약 45~50회, 4단계가 차례로 | `load-messenger-domain-dashboard.ts:222,228,248,257`, 신고 유형별 숫자에 큐 RPC 4번 + 프로필 4번(`:114-119`) | 45~50회, 대기 시간 4단계 합 |
| B7 | 중간 | 신고 처리 + 제재 묶음 — 같은 확인 반복 | 인증 2번(`report-queue/action/route.ts:123,127`), 방 owner_domain 3번(`admin-chat-moderation-cas.ts:72,173,268`), 방 갱신 신호 2번, 제재 3개 차례 실행(`:294,305,316`) | 30~35회 |
| B8 | 낮음 | 통화 기록·강제 종료 탭 count:'exact' + 정렬 색인 없음 | `list-admin-call-sessions.ts:107-115,217-222,257-262`. call_sessions 에 created_at 단독 색인 없음, audit_logs 에 action 색인 없음(운영 확인) | 현재 7,432·47,072행이라 느리지 않음, 늘면 병목 |
| B9 | 낮음 | 방 목록이 한 쪽 방의 참여자를 전부 읽고 6명만 씀 | `list-admin-rooms-paged.ts:339-342,365` | 운영 그룹 최대 10명이라 지금은 작음 |
| B10 | 낮음 | 사진·파일·영상·음성 전송마다 제한 조회 +1 (사진은 +2), 배달 주문 방도 조회 | `assert-messenger-room-send-allowed.ts:113` (병렬이라 대기 증가 없음) | 글 메시지는 +0 (RPC 안) |
| B11 | 낮음 | 방 상세 새로 고침에 취소 표시 없음 — 방을 빠르게 바꾸면 늦은 응답이 덮어쓸 수 있음 | `DetailPage.tsx:163-189` | 누수(interval·리스너 남음)는 범위 안에서 없음 |
| B12 | 낮음 | 회원 검색 `%q%` ILIKE 에 trigram 색인 없음 | `list-admin-rooms-paged.ts:278-282` 외 2곳 | profiles 규모상 지금은 작음 |

요청 예산: 위 어드민 API 12개는 `lib/perf/request-budget.ts` 미등록(규정상 하루 1,000건 미만 관리자 라우트는 허용 — `docs/request-budget-ssot.md:60`). 단 B1 은 열기 5번이면 1,000건.

### 다. 중복·단일 원본 위반·죽은 코드

| # | 등급 | 결함 | 근거 | 단일 원본으로 할 곳 |
|---|---|---|---|---|
| C1 | 중간 | 「채팅 이용 제한 유효」 판정이 4곳 | `chat-ban-core.ts:33-42`, `service.ts` 방 상세(글자 그대로), `restrictions/route.ts:57-62,93-97`(상태 재계산, `chatBanRowState` 는 운영 미사용), SQL RPC | TS = `chat-ban-core.ts` (여러 회원 조회 함수 추가), SQL 은 RPC 유지 |
| C2 | 중간 | 「대화 가능」 판정·주문 종료 상태 목록이 앱 검사와 따로 | `admin-room-send-state.ts:22,44` ↔ `assert-messenger-room-send-allowed.ts:18` (주석은 「같은 집합」이라 했으나 거짓) | `assert-messenger-room-send-allowed.ts` 의 상수·판정 공용화 |
| C3 | 낮음 | 주문 찾는 순서가 목록(연결 칸 먼저)과 상세(키 먼저) 반대, 상세 주석은 「같은 순서」라고 틀리게 적음 (#798 제 주석) | `list-admin-rooms-paged.ts:179-215` ↔ `service.ts:991-1043` | 공용 함수 1개 (운영 store_orders 0건이라 현재 차이 없음) |
| C4 | 낮음 | 방 종류 판정 3곳이 `trade_order:` 키를 서로 다르게 봄 | `room-domain-links.ts:31,65` ↔ `chat-content-access-policy.ts:67` ↔ `list-admin-rooms-paged.ts:166-169` | 운영에 chat_domain 빈 방 0 — 지금 영향 없음, 공용화만 |
| C5 | 낮음 | 제한 버튼 판정 `banAllowed` 가 `chatBanAppliesToRoom` 을 안 씀, 신고 상태 묶기가 방 상세에 따로 | `DetailPage.tsx:126-131,319` | `chat-ban-period.ts`, `admin-chat-report-queue-model.ts` |
| C6 | 낮음 | 통화 시간 계산 같은 식 2곳 | `list-admin-call-sessions.ts:189-191`, `service.ts:1266-1268` | `format-call-duration.ts` |
| C7 | 낮음 | 죽은 코드: `getAdminCommunityMessengerDashboard`(호출 0, `service.ts:684-843`), 옛 목록 화면의 안 쓰는 분기(`AdminChatListPage.tsx:131-147,248-305,496-537`), 방 상세 「기타 조치」 분기(`:681-687`) | — | 삭제 |
| C8 | 낮음 | 안 쓰는 문구 키: 옛 키 108개 이상(`admin-community-messenger.ts`), 새 키 10개(`admin-telring-ssot.ts`), 쓰지 않게 된 키 약 19개(`admin-chat-r1-pages.ts`) — 설계 §7 「옛 키 정리」 미이행 | — | 삭제 |
| C9 | 낮음 | 용어 불일치 남음: `admin_cm_moim_room_managed_by_moim` 「차단·보관…」(화면에 보임, 설계 용어 「정지」), 「Ghost」「ON/OFF」「활성 통화 세션」(미사용 키), 같은 값 키 3쌍 | 설계 §6-2 | 「정지」로 통일 |
| C10 | 낮음 | 생성된 경로 목록 낡음 — 없는 경로 4개 남음, 새 경로 2개 빠짐 | `docs/admin/_generated-route-inventory.json:1456-1462` | 다시 생성 |
| C11 | 참고 | 같은 화면 주소 2개(`/admin/chats/trade`·`?type=trade`), 옛 주소 2번 넘김, 배달 주문 채팅 메뉴 2곳(설계 승인 공통), 방 조치·메모 API 2벌(옛 거래/앱 채팅 분리) | `admin-menu.ts:639,887-889,1161,1173` | 설계 §8 의도 — 결함 아님, 메뉴 키 이름만 정리 |

### 라. telRING 범위 밖 (보고만)
- `sanctions` 에 같은 색인 `(user_id, end_at)` 2개 + `(user_id)` — 쓰기 부담만 늘림. `community_messenger_messages` 에도 `(room_id, sender_id, client_message_id)` 색인 2개 중복. 정리는 운영 DB 변경이라 별도 승인.

---

## 2. 수정 설계안

원칙: 계약·설계 문서(telring-admin-audit-2026-12-02.md §5~§8) 그대로, 한 작업 = PR 1개, 도메인 섞지 않음, 각 단계 끝에 화면이 깨진 상태로 두지 않음. 앱 쪽(메신저) 변경은 별도 단계·별도 승인.

### 1단계 — 어드민 정확성 (웹만, PR 1개, DB 변경 없음)
| 결함 | 수정 | 바뀌는 곳·영향 |
|---|---|---|
| A1 | 기록 카드 조회를 「이 방 대상 기록 전부(target_type 방·target_id 방, action 3종 제한 해제)」 + 「현재 참여자 대상 채팅 이용 제한·해제 기록(target_type member, target_id ∈ 참여자, action chat_member.*)」 두 갈래로. 둘 다 기존 색인 (target_type, target_id, created_at) 사용. 화면은 조치 종류·사유·관리자·시각 표시, 「기타 조치」 분기 실사용 | `group-room-ghost-service.ts` 조회 함수는 그룹 유령 열람 화면도 씀 → 새 함수 `listAdminRoomActionAudits` 로 분리, 기존 함수 유지 |
| A2·C2 | 「대화 가능」을 사람별로: 거래 방은 「구매자 나감 — 판매자만 보낼 수 있음」식 문구, 주문 종료 상태는 `assert-messenger-room-send-allowed.ts` 상수 공용 | 상세 상단 띠·문구 키 추가 |
| A3 | 참여자 줄에 거래 채팅 제한·1:1 차단·그룹 강퇴 배지 (방 상세 요청에 이미 있는 병렬 묶음에 1회 추가, 회원 묶음 조회) | 방 상세 +1회 (B3 에서 줄이는 회수 안) |
| A4·A5 | 신고 시트 `canBan` = 메신저 신고 && 피신고자 있음 && 배달 주문 방 아님 && chats 권한. 방 상세 버튼도 chats 권한 확인. 권한 정보는 이미 화면에 있는 관리자 권한 사용 | 마켓 › 거래 신고 탭도 같은 시트 → 함께 정상화 |
| A6·A11 | 그룹 정보 수정·메모 저장: 화면이 연 시점 값(이름·공지·소개 / 메모)을 같이 보내고 서버가 셋 모두 비교 → 다르면 409 「다른 관리자가 먼저 바꿨습니다」 | 기존 409 문구 재사용 |
| A7 | 검색어 이스케이프(쉼표·괄호·따옴표) 후 `.or()` | 목록 3곳(방·통화·제한) |
| A12 | 삭제된 방에 정지·보관·읽기 전용 → 서버 409 `room_deleted` | — |
| A13 | 문구 없는 오류 코드 11개 키 추가(ko·en), DB 오류 원문 대신 공통 「처리하지 못했습니다」 + 서버 로그 | 카탈로그 |
| A14 | 「원 신고 보기」 = 신고 1건 상세 주소 | — |
| A15·A16 | 가이드 「비공개 그룹만 내보내기」, 시트 아래 링크 문구를 「계정 정지는 회원 상세에서」로 통일 | 문구만 |
| A17 | 제한 시트 1단계 요약 칸에서 기간 줄 제거(확인 단계에서만 표시), aria-label 중복 제거 | — |
| A18 | 라디오에 id·htmlFor 명시(감싸기와 함께) — 원인 미확정이라 이름 연결을 이중으로 보장, 운영 화면에서 재확인 | — |
| C5·C9·A16 | `chatBanAppliesToRoom`·큐 모델 상태 묶기 사용, 「차단」→「정지」 문구 | — |

검증: 단위 시험(실패 재현) · typecheck:build/test · eslint · check:i18n-quality · test:ci · 독립 재감사 → 자동 병합 → 운영 화면(PC·휴대폰) 확인. 운영 사이트 열기 횟수는 시작 전에 승인받음.

### 2단계 — 호출 줄이기 (웹만, PR 1개, DB 변경 없음)
| 결함 | 수정 | 기대 |
|---|---|---|
| B1 | 방별 count 대신 대상 방들의 메시지 방 id 를 한 번에 읽어 서버에서 셈(운영 361행) | 210 → 약 8회 |
| B2 | 거래 탭은 숫자만 받는 가벼운 응답, `.in` 은 100개씩 나눠 병렬, id 배열 응답 제거 | 큰 응답 제거·숫자 틀림 방지 |
| B3 | 가드가 읽은 방 행 넘겨받기, 미처리 수는 신고 목록에서 계산, 진행 중 통화는 80행에서 거름, 강제 종료 감사는 이 방 target_id 로 직접 조회, 서로 상관없는 조회 병렬화, 조치 응답 뒤엔 바뀐 칸만 다시 받기 | 상세 ≈ 22 → 약 12회 |
| B4 | 죽은 구독 2개(audit_logs·reports) 제거, 이벤트 재요청 2초 묶기 | 메시지마다 22회 → 2초당 최대 1회 |
| B5 | 통화 구독 이벤트 3초 묶기 + 진행 중 탭이 보일 때만 구독 | 통화 1건당 5초마다 → 3초당 최대 1회 |
| B6 | 대시보드 단계 병렬, 신고 유형별 총수 1회 집계 | 45~50 → 약 35회, 대기 1단계 |
| B7 | 신고 처리 인증 1번·방 행 1번 재사용, 갱신 신호 1번으로 합침 | 30~35 → 약 20회 |
| B11 | 상세 새로 고침에 취소 표시 | — |
| — | 어드민 telRING 라우트 예산 등록(실측 뒤 값) | 예산 감시 대상화 |

### 3단계 — 정리 (웹만, PR 1개)
C1(제한 판정 단일화) · C3(주문 찾기 공용 함수·틀린 주석 정정) · C4(방 종류 판정 공용) · C6 · C7 죽은 코드 삭제 · C8 안 쓰는 키 약 137개 삭제 · C10 경로 목록 재생성 · C11 메뉴 키 이름. 동작 변화 없음 — 시험·화면 회귀 확인.

### 4단계 — DB 보강 (운영 DB 적용 승인 필요, PR 1개)
- A8: 채팅 이용 제한 걸기를 DB 함수 1개로(같은 회원 잠금 → 유효 행 확인 → 넣기), 해제는 그 회원의 유효 행 전부 해제.
- A9: 신고 처리 + 제재 묶음을 DB 함수 1개 트랜잭션으로(전부 성공 또는 전부 취소).
- A10: 어드민 방 삭제를 앱 방장 삭제와 같은 처리(초대 링크 끊기·대기 요청 거절) — 기존 `community_messenger_delete_private_group` 의 관리자용 변형.
- B8: `community_messenger_call_sessions(created_at desc)`, `audit_logs(action, created_at desc)` 색인.

### 5단계 — 앱 쪽 제한 안내 (메신저 hard-lock, 설계서·승인 먼저)
- A19: 제한 회원이 방을 열면 입력창 자리에 「운영 정책에 따라 채팅이 제한되었습니다 (~날짜)」 안내. 방 열기 부트스트랩 응답에 제한 여부 1칸 추가 방식 권장(추가 호출 0 이 되도록 기존 조회에 합침). 제한 걸기·해제 때 서버가 그 회원의 방 갱신 신호 발행.
- 메신저 방 계약(`docs/community-messenger-mobile-room-viewport.md`, `messenger-realtime-policy.md`) 영향 분석·실기 행렬을 먼저 문서로 승인받은 뒤 구현.

---

## 3. 확인 못 한 것
- 운영 화면 재확인(의심 사항 a 「기각」 라디오 이름) — 운영 사이트 열기 승인 12회 소진.
- 호출 수 운영 실측(위 값은 코드 계산).
- 관리자 계정이 실시간 이벤트를 실제로 받는지(전송 표에는 있으나 RLS 로 막히는지 미확인).
- iPhone 실기(채팅 이용 제한), 제한 중 사진·파일·음성 전송 실기.
