# telRING 최종 감사 5단계 — 앱 입력창 「채팅 이용 제한」 안내 설계서

- 작성: 2026-12-03 PHT · 기준 운영 코드 `3edfaf0`(#807 포함) · 운영 DB `ckdosyydvgzqwpbwuhon` 읽기 전용 조회
- 근거: `docs/audit/telring-final-audit-2026-12-02.md` A19 · 5단계(「메신저 hard-lock, 설계서·승인 먼저」)
- 배포 구분: **웹만** (네이티브·DB 변경 없음 → 배포 후 앱 재시작)
- 상태: **Owner 승인 대기** — 승인 전 구현하지 않는다.

---

## 1. 결함 (A19 그대로)

| 항목 | 지금 동작 | 증거 |
|---|---|---|
| 입력창 사전 안내 없음 | 제한 회원이 방을 열면 입력창이 그대로 열려 있고, 글을 다 쓴 뒤 보내기를 눌러야 스낵바 「운영 정책에 따라 채팅 이용이 제한되어…」가 뜬다 | 실기 12-02 21:18 PHT(PR #796 시험) · `messenger-room-action-error-messages.ts:121` |
| 사진·파일·음성 버튼도 열림 | 같은 이유로 첨부를 고르고 올리기 직전에 거절된다 | `assert-messenger-room-send-allowed.ts:153` (서버만 막음) |
| 기간 안내 없음 | 스낵바 문구에 언제까지인지 없다 | `lib/i18n/catalog/navigation.ts:197` |

막는 곳(서버 발송 검사·글 보내기 DB 함수)은 이미 운영에서 동작한다(#796 실기 PASS). 이번 단계는 **보이는 안내만** 고친다. 막는 판정은 바꾸지 않는다.

## 2. 바뀌는 동작 (승인되면)

1. 제한 중인 회원이 **일반 1:1·그룹·거래 방**을 열면, 입력창 자리에 기존 「채팅을 할 수 없습니다」 안내 줄이 나온다.
   - 2행: 「운영 정책에 따라 **12월 10일 오후 3:00까지** 채팅이 제한되었습니다. 이의신청은 고객센터에서 할 수 있습니다.」
   - 영구 제한: 「운영 정책에 따라 채팅이 제한되었습니다. 이의신청은 고객센터에서 할 수 있습니다.」(날짜 없음)
   - 입력칸·사진·파일·음성·스티커 버튼이 함께 숨는다(기존 막힘 방과 같은 화면).
2. **배달 주문 방은 그대로** 입력 가능(서버 판정 `chatBanAppliesToRoom` 과 같음 — 주문 연락이 끊기지 않게).
3. 방을 열어 둔 사이 제한이 걸리면: 첫 보내기가 서버에서 거절되는 순간(지금도 거절됨) **그 방 입력창이 바로 안내 줄로 바뀐다**. 추가 서버 호출 없음.
4. 제한이 풀리면: 방을 다시 열거나 앱이 방 정보를 다시 받을 때 입력창이 돌아온다.

## 3. 설계

### 3-1. 서버 — 방 정보에 제한 여부 1칸 (`viewerChatRestriction`)

| 파일·함수 | 바꾸는 것 |
|---|---|
| `lib/community-messenger/types.ts` `CommunityMessengerRoomSnapshot` | `viewerChatRestriction?: { until: string \| null } \| null` 추가 (`until` null = 영구) |
| `lib/community-messenger/chat-ban/chat-ban-core.ts` | `loadActiveChatBanCached(sb, userId)` 추가 — 서버 인스턴스 메모리 **30초** 캐시(회원별, 없음도 캐시). 조회 오류는 지금처럼 「없음」 |
| `lib/community-messenger/service.ts` `loadCommunityMessengerRoomSnapshotUncached` | **모든 티어(첫 화면 포함)** 에서 첫 DB 병렬 조회보다 먼저 `loadActiveChatBanCached` 를 시작 → 다른 조회와 동시에 끝나 지연 없음. 배달 주문 방이면 `null`. 스냅샷에 **항상 확정값**(`{until}` 또는 `null`)을 넣음 |
| 조용한 갱신(`silent_delta`) | **조회하지 않는다** — 방 정보 라우트에서 가장 자주 불리는 경로(예산 `/bootstrap` 2.5)라 요청을 늘리지 않는다. 방을 열어 둔 채 해제되면 다시 열 때 반영(§2-4) |
| 앱 진입 시드 승격(`use-messenger-room-client-phase1.ts`) | 대화 수가 같아 이전 스냅샷을 유지할 때도 시드의 제한 값은 반영(메모리 캐시로 다시 연 방) |

> 구현 중 독립 재감사(12-03)로 정정: 처음 설계(「첫 화면 단계는 조회하지 않고 뒤따르는 전체 응답에서 채움」)는 틀렸다. 앱 방 화면은 첫 화면 단계와 조용한 갱신만 요청하고 전체 응답을 받지 않아 값이 오지 않았다. 그래서 **방을 여는 첫 화면 응답**에 싣는다.
| 발송 검사 `assert-messenger-room-send-allowed.ts` | **바꾸지 않음** — 캐시 없는 원래 조회 그대로(막는 판정은 항상 최신) |

- 캐시 이유: 운영에 유효한 제한이 **0건**(12-03 조회 `sanctions` chat_ban 유효 0 / 전체 0)인데 방을 열 때마다 조회하면 Supabase 요청만 는다. 30초 캐시면 같은 회원이 방을 여러 개 열어도 30초에 1회.
- 캐시 때문에 생기는 차이: 다른 서버 인스턴스에서 걸린·풀린 제한이 안내 줄에 최대 30초 늦게 반영된다. 막는 판정은 캐시를 안 쓰므로 실제 발송 결과는 늦지 않다.
- 조회 비용: `sanctions` 의 `idx_sanctions_user`(user_id) 색인 사용 — 운영 색인 확인 완료.

### 3-2. 앱 — 기존 「막힘 판정 단일 정의」에 사유 1개 추가

새 화면·새 컴포넌트를 만들지 않는다. 지금 차단·거절·거래·주문 종료가 쓰는 길을 그대로 쓴다.

| 파일 | 바꾸는 것 |
|---|---|
| `lib/community-messenger/room/messenger-room-chat-unavailable.ts` `resolveMessengerRoomChatUnavailable` | 차단·거절 판정 **뒤**, 거래 판정 **앞**에 `viewerChatRestriction` 이 있으면 `{ code: "chat_restricted", until }` — 서버 발송 검사 순서(차단 → 채팅 제한 → 거래 → 주문 종료)와 같게 |
| `lib/community-messenger/room/use-messenger-room-composer-surface.ts:76` `roomUnavailable` | `Boolean(snapshot.viewerChatRestriction)` 추가 |
| `lib/community-messenger/room/phase2/use-messenger-room-phase2-room-presentation.ts:72` `roomUnavailable` | 같은 줄 추가 |
| `components/community-messenger/room/phase2/MessengerRoomChatUnavailableBar.tsx` | `code === "chat_restricted"` 이고 `until` 이 있으면 날짜 문구 키, 없으면 기존 키. 날짜는 `formatAppDateTime(until, 앱 언어)` (기기 시간대) |
| `lib/community-messenger/room/merge-community-messenger-foreground-bootstrap.ts` | `directMessageDenied` 와 같은 방식으로 병합(칸이 있으면 `null` 포함 덮음) + **대화 내용 비교 값에 제한 값 포함**(같은 대화면 새 값을 버리던 문제) |
| `lib/community-messenger/room/merge-community-messenger-silent-delta.ts` | 조용한 갱신 응답에 칸이 있을 때만 반영(지금 서버는 싣지 않음 — 칸 없으면 이전 값 유지) |
| `isViewerChatRestrictionActive` (판정 파일) | 끝 시각이 지난 값은 없음으로 — 서버 응답 전 기기 저장본에 남은 옛 값 대비 |
| 보내기 실패 처리(Phase2 컨트롤러 오류 문구 함수 + 여러 장·여러 개 보내기의 안내 끔 경로) | 응답 오류가 `chat_restricted` 이면 현재 스냅샷에 `viewerChatRestriction: { until: null }` 을 넣는다 → 입력창이 즉시 안내 줄로 바뀜(기존 스낵바는 유지, 추가 호출 0). 날짜는 다음 방 정보 응답에서 채워짐 |
| `CommunityMessengerRoomPass1ComposerShell.tsx` | 수정 없음 — 이미 `resolveMessengerRoomChatUnavailable` 를 쓴다(위 판정 변경이 그대로 반영됨). 구현 때 확인만 |

`roomUnavailable` 계산이 두 곳(`composer-surface`·`phase2 presentation`)에 따로 있는 것은 기존 구조다. 이번에는 두 곳에 같은 줄을 넣고, 공용화는 범위 밖(보고만).

### 3-3. 문구 (ko·en 동시, `lib/i18n/catalog/navigation.ts`)

| 키 | ko | en |
|---|---|---|
| `nav_messenger_chat_restricted_until` (신규) | 운영 정책에 따라 {date}까지 채팅이 제한되었습니다. 이의신청은 고객센터에서 할 수 있습니다. | Your chat is restricted until {date} under our policy. You can appeal in Customer Support. |
| `nav_messenger_chat_restricted` (기존 유지) | 영구·날짜 모름·발송 실패 스낵바에 그대로 사용 | — |

## 4. 최종 감사 설계와 달라진 점 (Owner 확인 필요)

최종 감사 5단계에는 「제한 걸기·해제 때 서버가 그 회원의 **방 갱신 신호(bump) 발행**」이 있었다. 이번 설계에서는 **넣지 않는다.**

- 이유: 방 갱신 신호는 방 단위라, 제한 회원 1명이 들어 있는 **모든 방의 모든 참여자**에게 신호가 가고 각자 방 정보를 다시 받는다(그룹 방이면 수십 명). 제한 1건마다 Supabase 요청이 크게 는다. 메신저 방 신호 계약(`docs/messenger-realtime-policy.md`)도 메시지 변경용이다.
- 대신: 위 3-1(방을 열 때 표시) + 3-2 보내기 실패 즉시 전환으로 「다 쓰고 나서야 막힘」 결함은 첫 1회 이후 사라진다. 남는 차이는 **방을 열어 둔 채 제한이 풀린 경우 다시 열 때까지 안내 줄이 남는 것**뿐이다.

## 5. Owner 결정 필요 (계약·지시에 없음 — 비워 둠)

| 항목 | 권장 | 비고 |
|---|---|---|
| 제한 걸 때 회원에게 앱 알림(푸시·알림함) 보낼지 | 이번 단계에서 보내지 않음 | A19 에 「알림 없음」이 적혀 있으나 문구·발송 정책 계약 없음 |
| 제한 회원의 **통화** 발신 막을지 | 막지 않음(지금 그대로) | 통화 변경 규정상 별도 설계·승인 대상. 이번 단계는 통화 코드를 건드리지 않는다 |

## 6. 영향 범위 · 깨질 수 있는 것

| 영향 | 확인 방법 |
|---|---|
| 방 정보 응답 크기 +1칸 (제한 없는 회원은 `null`) | 계약 시험 |
| 방 열기(첫 화면 응답) Supabase 요청: 1회당 최대 +1, 회원별 30초 캐시(인스턴스별 — 여러 인스턴스에서는 못 맞히는 경우가 많음). 조용한 갱신 0 | `lib/perf/request-budget.ts` 의 방 정보 라우트 예산(`/rooms/[roomId]` 15.5 · `/bootstrap` 2.5)을 넘지 않는지 단위 시험·배포 다음 날 하루 감시로 확인. 예산을 올리지 않는다 |
| 기기 저장본(방 스냅샷 캐시)에 옛 값이 남음 | 저장본으로 먼저 그린 뒤 서버 응답으로 덮음(기존 흐름). 저장본에 칸이 없으면 입력창 열림 → 서버 응답 뒤 안내 줄 |
| 모임 방(`withMoimReadonlyReason`) | 모임 읽기 전용 사유가 먼저, 그 다음 공용 판정 — 순서 시험 추가 |
| 거래 방에서 거래 막힘과 채팅 제한이 동시에 | 채팅 제한이 먼저(서버 순서와 같음) → 「상품 보기」 버튼 없음 |
| 통화·알림·Realtime·네이티브 | 손대지 않음 |
| 어드민 | 손대지 않음 (`admin-chat-ban.ts` 머리 주석 「잠금 없음」은 4단계 뒤 틀린 설명 — 같은 PR 에서 주석만 고침) |

## 7. 시험

**코드 (로컬 1회, 최종 트리)**
- `messenger-room-chat-unavailable` 순서: 삭제 → 정지 → 보관 → 읽기 전용 → 차단·거절 → **채팅 제한** → 거래 → 주문 종료
- 배달 주문 방: 스냅샷에 칸이 와도(오염) 서버가 조회하지 않음 / 판정 순서 시험
- 병합: 첫 화면 응답(칸 없음)이 전체 응답 값을 지우지 않음
- 보내기 실패 `chat_restricted` → 스냅샷 패치 → `roomUnavailable` true
- 캐시: 30초 안 2회 조회 = DB 1회, 오류 = 없음(허용)
- 문구: `check:i18n-quality`, 날짜/영구 분기
- `typecheck:build`·`typecheck:test`·eslint·`test:ci`

**실기 (운영, Owner 화면 기준 — 시험 계정 zxzx11 에 1일 제한을 걸었다가 바로 해제, 앞뒤 운영 기록 보고)**

| # | 기기 | 확인 |
|---|---|---|
| 1 | Android(Xiaomi) | 제한 중 1:1 방 열기 → 안내 줄·날짜·첨부 버튼 숨김 |
| 2 | Android | 그룹 방·거래 방 같은 확인 |
| 3 | Android | 배달 주문 방은 입력 가능 |
| 4 | Android | 방 열어 둔 채 제한 → 보내기 1회 거절 → 즉시 안내 줄 |
| 5 | Android | 해제 → 방 다시 열기 → 입력창 복귀 |
| 6 | iPhone | 1·5 반복 |

- 앱 실행 예상 6회(상한 10회 안) · 운영 Supabase 약 1,170건 예상. 운영 사이트 자동 열기(어드민에서 제한 걸기·해제)는 이 세션 상한을 다 써서 **추가 승인 필요**(약 2회).
- 시험 제한 행은 끝나고 백업 후 삭제(12-02 와 같은 방식).

## 8. 반영 방식

- 브랜치 1개 · PR 1개 · 병합 1회 · 운영 빌드 1회 (telRING 감사의 마지막 빌드).
- 메신저 hard-lock 영역이므로 자동 병합은 등록하지 않고 **Owner 「병합」 지시 뒤에만** 병합한다. 순서: ① 로컬 검증·독립 재감사 ② PR 보고 ③ Owner 「병합」 ④ 운영 확인 ⑤ 실기 ⑥ 보고. 실기 FAIL 이면 같은 작업으로 고쳐 다시 1회.
- 롤백: Vercel Instant Rollback(이전 운영 배포) — DB 변경이 없어 되돌릴 데이터 없음.
