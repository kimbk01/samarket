/**
 * K1 — 요청 예산 단일 정의 (SSOT). 사람용 문서: docs/request-budget-ssot.md
 * 설계: docs/audit/supabase-request-surge-2026-11-18/fundamental-countermeasure-design.md
 *
 * 라우트 예산 = API 요청 1회당 Supabase 호출 수(평균) 상한.
 * 초깃값은 운영 측정(2026-11-17 12:00 ~ 11-18 12:00 PHT, Vercel `external_api_request` ÷ `request.count`)을
 * 소수 첫째 자리 올림한 값이다. **내리기만 한다**(줄인 PR 이 같은 PR 에서 값을 낮춘다). 올리려면 Owner 승인.
 */

/** 라우트 경로(Next 앱 라우트 표기) → 요청 1회당 Supabase 호출 상한 */
export const ROUTE_SUPABASE_CALL_BUDGET: Readonly<Record<string, number>> = {
  /** A1·F7·F7-b 이후 — 운영 11-19 00~12 UTC 3.36(Vercel 3,054/908) · 계수기 3.20 → 4.0 (재감사 E) */
  "/api/community-messenger/calls/sessions/incoming": 4.0,
  /** B3 — access cleared_at 재사용으로 participants 1회 제거(미적용 DB는 폴백, 상한은 내린 값 유지) */
  /** #496·D4 이후 — 운영 11-19 00~12 UTC 5.16(Vercel 6,103/1,182) · 계수기 5.52 → 6.0 (재감사 E) */
  "/api/community-messenger/rooms/[roomId]/messages": 6.0,
  "/api/community-messenger/rooms/[roomId]/bootstrap": 2.5,
  "/api/community-messenger/presence": 1.1,
  "/api/me/notifications/badge-count": 5.2,
  /**
   * 2026-11-26 홈 슈퍼앱 개편 설계 v2 §3-6 「내 진행 중」 새 라우트. 실측 전 코드 계산값:
   * 로그인 확인 + 주문 1 + 숨긴 주문 1 + 매장 이름 1 + 상품 1 + 거래 채팅 1(거래 1건일 때) = 최대 6. 7일 뒤 Vercel 값으로 내린다.
   */
  "/api/home/my-activity": 6.0,
  /**
   * 2026-12-05 홈 v2 회원 카드 다시 만들기(설계 home-v2-redo §3-3 · Owner 「승인, 병합해」 2026-12-05 — 5.0 → 13.0 올림).
   * 숫자마다 목적지 화면과 같은 함수라 조회가 늘었다. 코드 계산: 로그인 확인 1 + 포인트 1 + CREW REP 2(회원·신뢰 스냅숏)
   * + 판매중 1 + 진행 중 주문 2(주문·숨긴 주문) + 구매 거래중 2~4(거래방·거래 채팅·글별 거래 채팅·후기) + 친구 요청 1 + 매장 1 = 11~13.
   * 홈이 v2(또는 v2 관리자만이면 관리자)일 때만 회원이 부른다 — 7일 뒤 Vercel 값으로 내리기만.
   * 2026-12-06 수정 D (Owner 「1·2·3번 구현 승인」): 포인트·CREW REP·판매중·진행 중 주문 6번 → DB 함수 `member_home_summary_counts` 1번.
   * 로그인 1 + DB 함수 1 + 구매 거래중 2~4 + 친구 요청 1 + 매장 1 = 6~8 → 13.0 → 8.0 (시험 `member-home-summary-counts` ③ 이 세어 고정).
   */
  "/api/home/hero-card": 8.0,
  /**
   * 2026-12-06 수정 D 신규 등록 — 내정보 요약. 예전: 숫자마다 목록 전체를 읽어 요청 1번 ≈ 14번(운영 12-05 Vercel).
   * 숫자 9칸 + CREW REP = DB 함수 `member_home_summary_counts` 1번. 로그인 1 + DB 함수 1 + 배너 1 + 이벤트 배너 확인 0~1 = 3~4.
   * (DB 함수 적용 전·오류 때는 예전 경로로 계산 — 운영 DB 적용 후 병합)
   */
  "/api/me/mypage-summary": 4.0,
  /**
   * 2026-12-05 정보 공유 「뉴스」 영상 띠(설계 §3-5). 서버 캐시(하루 1번 만료)만 읽고 엣지 60초 캐시(어드민 빼기·끄기가 1분 안에 반영) — 캐시가 빈 요청만 설정 2줄을 읽는다.
   */
  "/api/public/youtube-news": 0.1,
  /**
   * 2026-11-26 홈 telRING 최근 통화(설계 v2 §3-5·§6)가 첫 페이지를 부르게 되어 등록. 계수기 7일(11-19~26) 34호출/3요청 = 11.3 ·
   * 요청 1회 최대 16 — 표본 3건뿐이라 12.0 으로 두고 7일 뒤 Vercel 값으로 다시 맞춘다(내리기만).
   */
  "/api/community-messenger/calls": 12.0,
  /** 2026-11-20 고정값 3개 공유 캐시 → 5.0. 2026-11-26 #577 지역 이름 공유 · #592 차단·숨김 1조회 뒤 실측 3.74(Vercel 232/62, 11-25 09~24 UTC) → 4.0 */
  "/api/philife/neighborhood-feed": 4.0,
  "/api/stores/home-feed": 10.5,
  /**
   * 2026-12-06 디픽 재감사 D2 — 배달 검색(통합 검색 배달 구역). 배너 후보 조회를 매장·메뉴 검색과 병렬로. 코드 계산: 주소 1 + 검색 3 + 메뉴 부모 매장 1
   * + 거리 설정 0~1 + 배달 구역 2 + 배너 1(캠페인 0건)~6 = 약 9~14. 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만.
   */
  "/api/stores/search": 14.0,
  /**
   * 2026-12-06 디픽 재감사 D16 — 업종·정책·메뉴판(성공 60초·실패 10초 서버 캐시). 캐시 빈 요청 코드 계산 12~16, 적중 0.
   * 평균은 캐시 적중률에 달림 — 4.0 으로 두고 7일 뒤 Vercel 값으로 내리기만.
   */
  "/api/stores/taxonomy": 4.0,
  "/api/community-messenger/calls/sessions/[sessionId]": 5.0,
  "/api/community-messenger/bootstrap": 12.0,
  "/api/me/notifications/room-read": 16.0,
  "/api/community-messenger/rooms/[roomId]": 15.5,
  "/api/community-messenger/friend-requests": 1.3,
  "/api/me/profile": 2.3,
  "/api/community-messenger/trade-chat-list-meta": 15.0,
  "/api/me/mandatory-address-gate": 2.9,
  "/api/cron/delivery-ads-schedule-transitions": 11.0,
  /** 2026-11-27 광고 B-DB FB-12 — 하루 1회: DB 함수 1회 + 반려 건마다 언어 조회·알림(평소 0건) */
  "/api/cron/feed-ad-requests-review-expire": 1.0,
  /** 2026-11-27 최종 설계 단계 1: 인트로 정책 설정 공유 캐시 → 정책 읽기 −1 (코드 계산값, 7일 뒤 Vercel 값으로 내리기만) */
  "/api/launch-intro/live": 2.0,
  /**
   * 인트로 남은 일 §4-2 (2026-11-30): 네이티브 인트로 노출·완료·건너뛰기·누름 기록. 코드 계산 최대값 =
   * 소재 상태 읽기 1 + 기록 넣기 1 + 로그인 토큰 만료 때 인증 서버 1(앱을 오래 쉬었다 새로 켤 때 흔함, 재감사).
   * 출시 전이라 운영 측정이 없다 — 스토어 출시 뒤 7일 운영 값으로 내린다.
   */
  "/api/launch-intro/events": 3.0,
  "/api/me/notification-settings": 3.5,
  /**
   * 광고 감사 2026-12-01 후속(12-02 예산 점검 5.8 초과 — 홈 팝업 4개 노출 뒤): 캠페인·소재·노출 위치 = 서버 공유 캐시,
   * 마지막 노출 = DB 함수 1번(예전 후보마다 1번), 「본 이벤트」 읽기는 이벤트 연결 팝업이 있을 때만.
   * 코드 계산(회원): 숨김 1 + 마지막 노출 1 = 2 · 캐시가 빈 요청만 +3(60초에 1번). 예산은 그대로 두고 7일 운영 값으로 확인.
   */
  "/api/platform-popup/resolve": 2.4,
  /**
   * 광고 감사 2026-12-01 피드 배너: 공개 풀을 서버 공유 캐시로 읽는다(어드민 저장 시 즉시 만료 · 자연 만료 60초).
   * 예전에는 요청마다 6번 안팎(캠페인·소재·닉네임 2·목적지 확인·다음 시작) 읽었다. 코드 계산: 캐시 적중 0 · 캐시가 빈 요청 최대 7
   * (캠페인 1 + 그림 1 + 닉네임 2 + 목적지 2 + 이벤트 id 1). 트래픽이 적은 시간에는 평균이 높아질 수 있어 최대값으로 두고,
   * 7일 운영 값으로 내리기만(재감사). 앱 복귀(60초 이상 숨김) 다시 받기로 요청 수는 늘지만 Supabase 호출은 캐시가 받는다.
   */
  "/api/feed-ads/active": 7.0,
  /**
   * 2026-12-05 허브 진입 남은 위험 설계 판 2 §7-1-2 — 허브 첫 화면 자리용 공개 설정 묶음(신규). 코드 계산 최대값(모든 서버 캐시가 빈 요청):
   * 홈 구성 1 + 배달 오픈 상태 1 + 이벤트 배너 2자리 × (배포 1 + 이벤트 1) 4 + 로그인 방법 1 + 아이디 로그인 설정 1 + 관심이웃 띠 설정 1 = 9.
   * 항목마다 서버 60초 공유 캐시 · 응답은 엣지 60초 캐시(`s-maxage=60`) · 앱은 문서당 쉬는 시간 1회 + 포그라운드 복귀(60초 간격)·통화/방 경로 제외.
   * 평소 요청은 캐시 적중(0)이라 평균은 이보다 낮다 — 7일 Vercel 값으로 내리기만.
   */
  "/api/public/hub-config": 9.0,
  "/api/me/settings": 1.9,
  /**
   * 운영 측정값. 2026-11-28 모임 R4 #7·8: 비공개 기준일(inactive_unlist_days)을 5분 캐시로 읽는다 — 줄어드는 양은 인스턴스별 캐시 적중률에
   * 달려(못 맞으면 0) 미리 정할 수 없다. 2.6 유지, 7일 측정 뒤 내리기만.
   */
  "/api/moim": 2.6,
  /**
   * 2026-11-28 모임 3번 묶음 E3·E6(설계 승인값) — 모임 상세. 코드 계산(멤버): 접근 3 + 병렬 9 + 글 작성자·다가오는 일정 병렬 2 = 14
   * (모임장 +1 · 인증 확인 0~1 은 경보 여유 ×1.2 안). E3 전 15~18: 게시판 재조회 2회·작성자 1회 제거. 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만.
   * 2026-11-28 모임 R4 #7·8: 멤버는 신청·차단·일정 미리보기 3회를 읽지 않는다(멤버 11 · 비멤버 14 그대로). 예산은 평균이라
   * 12.0 으로 내린다 — 비멤버만 오는 날(14)도 경보 여유 ×1.2(14.4) 안. 7일 측정 뒤 내리기만.
   */
  "/api/moim/[moimId]": 12.0,
  /** 2026-11-28 모임 E6 — 카테고리 1 + 만들기 화면만 대표 주소 1(`?withArea=1`). 6번 묶음 B11 글자 수 정책은 5분 캐시(평균 +0). 코드 계산, 7일 뒤 내리기만 */
  "/api/moim/categories": 2.0,
  /**
   * 2026-11-28 모임 6번 묶음 F11 — 모임 안 검색(새 라우트, 시안 U4 ⌕). 코드 계산: 접근 3 + 글 1 + 글 작성자·게시판 2 + 일정 1 + 일정 모임장·내 참여 2 = 9,
   * 인증 확인 0~1. 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만.
   */
  "/api/moim/[moimId]/search": 10.0,
  "/api/favorites/list": 2.9,
  "/api/me/stores": 2.4,
  /**
   * 2026-11-30 수수료 감면(Owner 「함께 넣어 진행」) 새 라우트 — 사장님 정산 카드·홈 띠가 화면 열 때 1회(폴링 없음).
   * 코드 계산: 로그인 1 + 세션 1 + 매장 소유 1 + 일정 함수 1 + 합계 함수 1 = 5 (정산 카드). 홈 띠는 `?part=schedule` 로 합계 없이 4
   * (마무리 감사). 평균은 두 화면 비율에 달려 4~5 — 최대 경로 5.0 유지, 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만.
   */
  "/api/me/stores/[storeId]/fee-relief": 5.0,
  /**
   * 2026-12-06 디픽 재감사 D3 — 업종·종류 조회 1회로 합침·샘플 매장은 조건 계산 생략. 코드 계산: 실매장 로그인 1 + 세션 1 + 소유 1
   * + 업종·종류 1 + 동의·수정값 2(병렬) + 약관 1~2 + 무료 규칙 1 + 약속·요율 함수 2 + 문서 0~1 = 10~12, 샘플 매장 5~6. 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만.
   */
  "/api/me/stores/[storeId]/partner-agreement": 12.0,
  /**
   * 2026-12-06 디픽 재감사 D6 — 사장님 Partner 멤버십 화면. 코드 계산: 로그인·세션·소유·설정·열린 멤버십·최근 멤버십 6 + 가입 대기일 때 결제 확보 1 = 최대 7.
   */
  "/api/me/delivery-ads/partner": 7.0,
  /**
   * 2026-12-06 디픽 재감사 D11 — 사장님 광고 허브. 코드 계산: 세션 1 + 매장·광고 2종·안 읽음 약 3 + 매장별 Cash 잔액 N(병렬). 매장 4곳 기준 8.
   */
  "/api/me/delivery-ads": 8.0,
  /**
   * 2026-12-05 디픽 S22 매장 상세 「받을 수 있는 쿠폰」 줄 — 매장 상세 진입당 유휴 시 1회(기기 메모리 60초, 샘플·판매 차단 매장은 안 부름).
   * 코드 계산 2~7: 로그인 0~1 + 활성 캠페인 1 + 회원 문맥 0~2 + 보유 쿠폰 0~1 + 캠페인 상세 0~1 + 매장 그림 1. 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만.
   */
  "/api/me/store-coupons/claimable": 7.0,
  "/api/platform-promotion/reconcile-guest": 2.1,
  "/api/platform-popup/ptr-reveal": 2.1,
  /** 2026-11-26 광고 감사 E 신설 — 코드 계산 10(상위노출 가격 1 · 배너 가격 1 · 매장 광고 설정 5 · 홈 선반 1 · 업종 정책 1 · 업종 1 · R-18·R-23), 운영 측정 전. 열 때 1회(고정 카드·고객센터 「광고 금액 확인」) */
  "/api/ads/pricing-guide": 13.0,
  "/api/community-messenger/calls/sessions/stale-cleanup": 2.7,
  /** 2026-11-26 D6 인스턴스 공유 캐시(1시간·관리자 저장 시 만료) — 전: 2.89(11-25 Vercel 260/90). 상한 계산: 하루 비는 횟수 ≤ 24 × 표 3 + 인증 키 ≈ 요청 90 에 1.0 → 1.2 (실측 전) */
  "/api/app/notification-sound-ssot": 1.2,
  "/api/me/devices/register": 1.9,
  /** 2026-11-30 가입자 설치 출처(docs/audit/install-attribution-design-2026-11-30.md) — 가입자당 평생 1회, 코드 계산 2(인증 1·삽입 1), 운영 측정 전 */
  "/api/me/install-source": 2.0,
  /** 2026-12-02 설치 출처 첫 실행 기록(docs/audit/install-referral-first-open-design-2026-12-02.md) — 설치당 평생 1회, 코드 계산 1(삽입) + 인스턴스 시간당 1회 정리, 운영 측정 전 */
  "/api/telemetry/install-referral": 1.1,
  /** 같은 설계 — 로그인 회원·기기당 평생 1회, 코드 계산 2(인증 1·연결 1), 운영 측정 전 */
  "/api/telemetry/install-referral/link": 2.0,
  /** 2026-12-04 설치 단계 기록(docs/marketing/install-funnel-measurement-design-2026-12-04.md) — 설치당 단계마다 평생 1회(최대 5), 코드 계산 1(갱신, 인증 없음), 운영 측정 전 */
  "/api/telemetry/install-referral/step": 1.0,
  /** 2026-12-04 게시물 「번역 보기」(로컬 docs/audit/post-auto-translation-design-2026-12-04.md) — 회원이 버튼을 누를 때만.
   *  코드 계산 — 저장본 있음: 글 읽기 최대 4(글 행 0~1 공유 캐시 · 차단 1 · 작성자 1 · 출처/블록 0~1) + 저장본 1 = 5.
   *  새 번역: + 호출 기록 넣기 1 + 하루 한도 집계 2(넣은 뒤 순번 · 회원·전체) + 번역 저장 1 + 기록 마감 1 = 10.
   *  (한도 초과로 거절될 때만 자기 행 지우기 1 — 번역·저장·마감 없음이라 합계는 더 적다)
   *  (정보 공유 보는 사람 상태 6회는 skipViewerState 로 뺌 · 운영에 Redis 없어 하루 한도는 DB 로 셈) · 인증 getClaims 0~1. 운영 측정 전 */
  "/api/post-translations": 10.0,
  "/api/community-messenger/rooms/[roomId]/peer-relation": 3.1,
  "/api/auth/session": 1.8,
  "/api/philife/posts": 7.8,
  /**
   * 2026-12-06 라운지 공감·댓글·조회 호출 줄이기 (로컬 docs/audit/lounge-engagement-request-cost-design-2026-12-06.md v2) — 신규 등록.
   * 수정 전 운영 7일 실측(계수기 `cm_monitoring_rollup_hourly`, 11-29~12-06): 공감 25.76(2,061/80) · 댓글 쓰기 30.13(3,796/126) ·
   * 댓글 읽기 5.07(1,632/322) · 조회 기록 3.64(743/204). 여기서 모든 요청에서 확실히 빠지는 호출만 뺐다:
   * 공감 −1(같은 글 다시 읽기) · 댓글 쓰기 −2(같은 글 다시 읽기 · 포인트 단계 글 읽기) · 댓글 읽기 −1 · 조회 기록 −1.
   * 알림 단계 차단 재확인 생략(받는 사람마다 −1~2)은 알림이 갈 때만 줄어 값에 넣지 않았다. 응답 뒤 알림·푸시 호출 포함 평균. 7일 뒤 운영 값으로 내리기만.
   */
  /**
   * 2026-12-06 같은 날 2차(Owner 「1·2·3번 구현 승인」 · 회원별 한도 없음) — 요청 안 확인을 DB 함수 1번으로
   * (`community_post_like_set`·`community_comment_guard`, 마이그레이션 20271206200000). 시험으로 센 요청 안 호출:
   * 공감 새로 넣기 6 → 2 · 해제 5 → 1 · 이미 공감 4 → 2 → −4(새 공감·해제 기준) · 댓글 쓰기(관문 뒤) 6 → 2
   * (설정 공유 캐시 −1 · 글·차단·마지막 댓글 3 → 1 · 포인트 profiles 다시 읽기 −1) → −4. 함수 적용 전 DB 에서는 예전 경로라 값이 그대로다 —
   * DB 적용 뒤 7일 운영 값으로 다시 맞춘다(내리기만).
   */
  "/api/philife/posts/[postId]/like": 20.8,
  "/api/philife/posts/[postId]/comments@post": 24.2,
  "/api/philife/posts/[postId]/comments@get": 4.1,
  "/api/philife/posts/[postId]/view": 2.7,
  /**
   * 2026-12-06 호출 급증 감사(F8·③) — 서버 렌더 상세 페이지 **신규 등록**(예산 표에 페이지가 하나도 없었다).
   * 운영 Vercel 12-05 PHT 하루 실측: 거래 상세 2,636/541 = 4.87 → 4.9 · 라운지 상세 3,570/1,091 = 3.27 → 3.3.
   * 12-03~04 목록 카드 미리받기로 거래 상세가 하루 12,906건이 됐을 때 예산이 없어 잡히지 않았다(#878 로 수정). 내리기만.
   */
  "/post/[id]": 4.9,
  "/philife/[postId]": 3.3,
  "/api/cron/store-order-accept-reminders": 1.0,
  "/api/cron/commerce-notification-push-handoff": 2.0,
  "/api/cron/notification-push-handoff": 1.0,
  "/api/cron/store-orders-accept-timeout": 1.0,
  /** 고정 바닥 1단계(2026-11-26) — 자동 취소·독촉 예약 실행을 합침. 대기 주문 없으면 확인 읽기 1번 */
  "/api/cron/store-orders-minute-tick": 1.0,
  /** D4 매시 이상 감시(2026-11-26) — 집계 읽기 1번(재감사 v2 §5-8: 실시간·관리자 라우트 두 읽기를 한 쿼리로, 예전 2번), 이상 시 알림 쓰기. 운영 7일 2.22 중 알림분 ≈0.22 → 1.22 */
  "/api/cron/hourly-anomaly-watch": 1.5,
  "/api/me/notifications": 1.5,
  "/api/philife/neighborhood-topic-options": 1.5,
  /** 2026-12-04 홈 선반 직렬 사슬 설계 §5-4 — 앱 홈이 더 부르지 않음(옛 화면 호환 1주기). 7일 호출 0 확인 뒤 라우트와 함께 삭제 */
  "/api/home/store-menus": 2.2,
  /**
   * 2026-12-04 홈 선반 직렬 사슬 설계 §5-6 — 홈 「배달 매장」 선반 한 번 응답(예전 home-feed + store-menus 2요청).
   * 코드 계산(회원·저장 주소·새 순위 방식): 로그인 확인 0~1 + 저장 주소 1 + 배달 거리 정책 0~1(15초 캐시) + 후보 RPC 1 +
   * `stores` 1 + 서비스 영역 1~2 + 최종 서비스 영역 0~1(거리축 끔일 때만) + 메뉴 1 + 직접 고른 메뉴 0~1 = 보통 5~7 · 최대 10.
   * 홈 구성은 태그 캐시(1시간). 판정은 캐시하지 않는다(배달 hard lock). 7일 뒤 Vercel 값으로 내리기만.
   */
  "/api/home/stores-shelf": 8.0,
  "/api/cron/admin-notification-delivery": 4.0,
  "/api/community-messenger/friends": 5.8,
  /**
   * 2026-11-28 모임 E6·E9 — 2026-11-19 예약 작업 2번에서 DB 단계 7개를 `moim_cron_tick` 1회로 합친 뒤 내리지 않았던 값(7.0).
   * 할 일 없음 = 1. 후기·리마인드 알림이 있을 때만 받는 사람 수에 비례(언어 일괄 2 + 받는 사람당 저장). 하루 144회 중 대부분이 0건 → 4.0. 7일 뒤 실측으로 내리기만
   */
  "/api/cron/moim-schedules": 4.0,
  /**
   * 2026-11-28 모임 R2 N-06 — 모임 알림 목적지 화면 읽음이 이 라우트를 쓰게 되어 등록(코드 계산값, 7일 뒤 실측으로 내리기만).
   * 로그인 1 + 읽음 갱신 1 + 배지 기준 다시 계산(`issueDomainBadgeAuthorityForAck` — 배지 숫자 라우트와 같은 계산, 그 예산 5.2) ≈ 7. 모임 종류는 표적 정리가 없다.
   * 화면은 커뮤니티 활동 안 읽은 알림이 0 이면 부르지 않는다(`use-moim-notification-read.ts`).
   */
  "/api/me/notifications/read-thread": 8.0,
  "/api/admin/inbox": 4.5,
  "/api/me/address-defaults": 1.1,
  /**
   * 2026-12-06 주소 단일 정의 3단계 O11 — 주소 쓰기 경로 신규 등록(코드 계산값, 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만).
   * 로그인 확인은 토큰 직접 확인(0, 만료 때만 +1). 계산 내역은 `docs/request-budget-ssot.md` §4-11.
   * 목록 GET = 목록 1. 사용 표시 = UPDATE 1.
   * 추가 POST = 같은 요청 확인 1 + 이름 중복 1 + 넣기 1 + 대표 있음 확인 1 + 목록 1 = 5 · 첫 주소(대표 지정) +대표 함수 1 + 위치 읽기 1 + 위치 쓰기 0~1 + 표시 정리 1 = 8~9.
   * 수정 PATCH = 행 1 + 이름 중복 0~1 + 쓰기 1 + 목록 1 = 3~4 · 대표 지정 +대표 함수 1 + 위치 읽기 1 + 위치 쓰기 0~1 + 표시 정리 1 = 7~8.
   * 삭제 DELETE = 행 1 + 끄기 1 + 목록 1 = 3 · 대표 삭제(승계) +대표 함수 1 + 위치 읽기 1 + 위치 쓰기 0~1 + 표시 정리 1 = 6~7.
   * (매장 연결 주소는 +중복 확인 1 + 매장 읽기 1, 매장 위치를 실제로 바꿀 때만 매장 쓰기·노출 재계산 — 운영 1건)
   */
  "/api/me/addresses@get": 1.1,
  "/api/me/addresses@post": 9.0,
  "/api/me/addresses/[id]@patch": 8.0,
  "/api/me/addresses/[id]@delete": 7.0,
  "/api/me/addresses/[id]/mark-used": 1.1,
  /**
   * 2026-11-27 최종 설계 단계 1: 설정 1키 공유 캐시(저장 시 즉시 만료·안전망 1시간) → 요청당 거의 0.
   * 코드 계산값 0.5(캐시 만료 직후·새 배포 첫 요청 여유) — 7일 뒤 Vercel 값으로 내리기만.
   */
  "/api/app-settings": 0.5,
  "/api/app/startup-config": 0.5,
  "/api/me/store-owner-hub-badge": 1.0,
  /** 2026-11-26 D (Owner 승인): #562 받은 알림 요약을 종에 합친 뒤 구조 값 — 인증 1 · 처리 대기 1 · 받은 알림 1 · 발송 상태 1. 실측 4.05(Vercel 304/75, 11-25 09~12 UTC) → 4.0 */
  "/api/admin/admin-bell": 4.0,
  /**
   * 2026-12-02 시스템 상태 재구성 (감사 v3 6-2 재감사 「예산 미등록」) — 코드 구조값, 운영 측정 전 · 7일 뒤 Vercel 값으로 내리기만.
   * GET(최고관리자만): 권한 2 + 집계 24시간 행 페이지 N(1,000행/쪽 — 계수기 라우트 수 × 24시간, 최대 4쪽으로 계산)
   * + 최신 집계 시각 1 + 경보 7일 1 + DB 기능 감지 1(실패 시 저장 행 +1) = 최대 10. 화면을 열거나 새로고침할 때만 1번.
   */
  "/api/admin/runtime-health": 10.0,
  /**
   * 2026-11-30 수수료 감면 관리자 API (마무리 감사 「예산 미등록」) — 코드 계산, 운영 측정 전 · 7일 뒤 Vercel 값으로 내리기만.
   * 목록 GET: 권한 2(요청당 1번 — 쓰기 버튼 여부도 같은 결과) + 규칙 1 + 중지 기록 1 + 기간 합계 1 = 5 · 만들기 POST: 권한 2 + 만들기 1 + 감사 기록 1 = 4.
   */
  "/api/admin/fee-reliefs": 5.0,
  /** 상세 GET: 권한 2 + 규칙 1 + 변경 기록 1 + 관리자 이름 1 + 합계 1 = 6 · 바꾸기 PATCH: 권한 2 + 규칙 한 줄 1 + 바꾸기 1 + 감사 기록 1 = 5 */
  "/api/admin/fee-reliefs/[id]": 6.0,
  /** 미리보기 POST: 권한 2~3 + 미리보기 함수 1 (입력이 멈춘 뒤 400ms 에 1번) */
  "/api/admin/fee-reliefs/preview": 4.0,
  /**
   * 2026-12-02 결제·정산 한 화면(/admin/finance) 읽기 전용 집계 — 코드 계산, 운영 측정 전 · 7일 뒤 Vercel 값으로 내리기만.
   * 권한 2 + DB 함수 1(목록·장부·처리 대기·조치) · 요약(view=summary)만 DB 함수 3(회원·매장·처리 대기 동시) = 최대 5.
   */
  "/api/admin/finance/settlement": 5.0,
  /** 2026-12-02 보관 기록(압축본) 목록 — 최고관리자 확인 2 + 목록 함수 1. 정산 화면은 최고관리자에게만 이 목록을 읽는다. */
  "/api/admin/finance/archive": 3.0,
  /**
   * 2026-12-02 보관 기록 표 — 한 쪽 보기 = 최고관리자 확인 2 + 행 함수 1 = 3 · CSV 내려받기 = 2 + 쪽 수(쪽당 함수 1, 최대 400쪽).
   * CSV 는 최고관리자가 드물게 누르는 내려받기 → 하루 평균 기준 10 으로 두고 7일 측정 뒤 내리기만.
   */
  "/api/admin/finance/archive/[id]": 10.0,
  /** 2026-12-02 코드 계산 · 7일 뒤 Vercel 값으로 내리기만 — 알림 발송 내역: 권한 2 + 출처 읽기(캠페인 ≤3 · 업데이트 안내 ≤5 · 출시 기록 1 · 매장 공지 감사 1 · 매장 공지 알림 행 ≤5(12-03 2단계, 보통 1) · 시험 푸시 1) + 쪽 안 숫자(회차 ≤2 · 발송 기록 ≤5 · 공지 제목 1 · 이름 1) = 최대 26 · 운영 보통 8(12-02 재감사 실측 7 + 매장 공지 알림 행 1) → 예산 22 안. 받은 사람(recipients=app_release) = 2 + 1 + 200명당 2(최대 10) = 최대 13 · 어드민 감사 9단계 NS8(2026-12-04): 출처 탭은 그 출처만 읽음(직접 보냄 2 + 캠페인 ≤3 + 쪽 숫자) — 기본 「전체」 최대 26 은 그대로라 상한 유지 */
  "/api/admin/notification-history": 22.0,
  /**
   * 알림 › 자동 알림 현황(읽기 전용, 화면을 열거나 기간을 바꿀 때 1번). 2026-12-02 재감사 DB 적용(마이그레이션 20271202260000):
   * 권한 2 + DB 묶음 함수 `admin_notification_auto_status_groups` 1 = 3 (기간·알림 수와 상관없이 고정).
   * 예전 11(네 표 1,000행씩 쪽 읽기 · 알림이 늘면 증가) → 3 으로 내림.
   */
  "/api/admin/notification-auto-status": 3.0,
  /**
   * 2026-11-29 대시보드 자동 갱신 호출 비용 설계(Owner 「구현 승인」) — 예산 표에 없던 라우트를 등록.
   * 고치기 전 운영 실측 59.7(Vercel 11-29 11:15~ PHT, Supabase 6,444 / 요청 108). 이 PR: 알림 지표 건수만(A) ·
   * 서버 공유 1분 캐시(B — 같은 분 두 번째 창부터 인증만) · 입력 없이 10분이면 쉼(C, 요청 수 자체를 줄임).
   * 요청당 평균은 공유 캐시 적중률에 달려 미리 정할 수 없다 → 실측값 60.0 으로 등록하고 7일 측정 뒤 내리기만.
   */
  "/api/admin/dashboard/overview": 60.0,
  "/api/community-messenger/home-sync": 5.0,
  "/api/cron/notification-campaigns-dispatch-scheduled": 2.0,
  "/api/cron/store-orders-sla-scan": 2.0,
  /** 2026-12-03 배달 경고 동기화(A안) — DB 함수 `delivery_alert_sync_tick` 1번 = 1 · 5분마다(하루 288회 ≈ 288건) */
  "/api/cron/delivery-alert-sync": 1.0,
  "/api/me/trade-presence/beacon": 0.9,
  "/api/support/category-settings": 1.0,
  /**
   * 고객센터 (2026-11-29 전체 수정 · **실측**: `lib/support/__tests__/support-full-fix-server-2026-11-29.test.ts` 「요청 예산」이
   * 요청 1회의 DB 호출(from·rpc + 인증 + 언어 읽기 2 + 매장 소유 + 감사 기록 + 흉내 낸 어드민 알림 함수 호출)을 세어 예산 이하를 시험으로 고정한다 ·
   * 5차 재감사: 어드민 알림 읽음 함수를 세지 않던 셈을 바로잡았고, 답 받은 글·담당 지정 알림 읽음은 응답 뒤로 옮겨 답변 13).
   * 응답 뒤(`after`) 작업 — 어드민 알림 만들기·되살림(받는 어드민 수 비례) · 고객 푸시 · 숫자 신호 · 재전송 정리 — 는 요청 안에서 시작하지 않는다.
   * 목록 `/api/support/cases`: FAB 숫자 2 · 쓰기 창 진행 중(`limit` 만) 3 · 「내 문의」 첫 페이지 3(진행 중을 한 번 읽어 개수·첫 페이지 · 사장님 포함).
   */
  "/api/support/cases": 3.0,
  /** 고객 상세: GET 4(사장님) · seen 7(사장님 · 보여 준 글 수와 무관 — 안 읽은 알림 한 번 읽고 id 로 한 번에) · 추가 문의 5 · 「확인했어요」 ≤7 (실측) */
  "/api/support/cases/[caseId]": 7.0,
  /** 접수: 회원 3 · 사장님 4 (같은 요청 id 확인은 속도 제한에 걸렸을 때만 · 판정은 접수 DB 함수 안) — 실측. 참조·안내문이 있으면 +1~3 */
  "/api/support/cases/open": 7.0,
  /**
   * 어드민 목록 GET: 권한 확인 2 + 목록 1(검색어 있으면 회원·매장 +2) + 탭 숫자 5 + 표시 이름 1~2 = 9~12 (L6: assignee=ME 인증 다시 읽기 제거).
   * 정보 공유 문의 범위판 `group=community&tabCounts=1` (2026-12-02 코드 계산값): 전체 탭 숫자 5 대신 같은 범위·같은 조건 탭 숫자 5
   * (목록과 병렬 · 검색어 회원·매장 찾기는 1번만) = 9~12 그대로. 화면 1회 = 이 요청 1번 (예전: 목록 1 + 탭별 4번 = 5번).
   */
  "/api/admin/support/cases": 12.0,
  /**
   * 어드민 상세 (실측 · 감사 기록 포함): 답변 13(답 쓰는 사이 고객 글이 와도 13 — 그 글 알림은 응답 뒤) · 답변 재전송 4 · 답변 삭제 13 ·
   * GET 6 · seen 8 · 종료 7.
   */
  "/api/admin/support/cases/[caseId]": 13.0,
  /**
   * 고객센터 담당자 후보 (어드민 감사 5단계 NS7 · 재감사 2026-12-03 신규 등록, 코드 계산 · 7일 뒤 Vercel 값으로 내리기만):
   * 권한 2 + 멤버십 1 + 프로필 1 + 저장 권한 0~1 = 4~5 — 관리자 수와 무관 (예전 관리자 1명당 약 3회).
   */
  "/api/admin/support/assignees": 5.0,
  /** 정보 공유 어드민 게시글 목록 (2026-12-02 코드 계산값 · 3단계 탭 7개): 권한 확인 2 + 목록 1 + 탭 숫자 5(목록과 병렬 — 지금 탭은 목록 count, 전체 = 게시 중+숨김+삭제) + 작성자 표시 1 = 9 */
  "/api/admin/community/engine/posts": 9.0,
  /** 정보 공유 어드민 댓글 목록 (2026-12-02 코드 계산값): 권한 확인 2 + 목록 함수 1 + 행 1 + 글 제목 1 + 부모 댓글 1 + 신고 1 + 표시 이름 1 + 탭 숫자 5(목록과 병렬) = 13 */
  "/api/admin/community/engine/comments": 13.0,
  /**
   * 정보 공유 관리자 글 쓰기 (2026-12-02 신규 · 3단계 C1 · 코드 계산값): 권한 확인 2 + 섹션 slug 1 + 주제 확인 2(섹션·주제) +
   * 동네 0~2(locations 확인·없으면 생성) + 활성 섹션 1 + 글 저장 1 + 사진 행 0~2(지우기·쓰기) + 고정 함수 0~1 + 감사 1 = 8~13
   */
  "/api/admin/community/engine/posts/create": 13.0,
  /**
   * 정보 공유 공지 고정 순서 (2026-12-02 신규 · 3단계 C8 · 코드 계산값): 권한 확인 2 + 지금 고정 묶음 1 +
   * 순서 저장 DB 함수 1(한 트랜잭션) + 바뀐 글마다 감사 1 (고정 한도 피드 3 → 감사 최대 3) = 4~7
   */
  "/api/admin/community/notices/pin-order": 7.0,
  /* 3단계 댓글 시트(2026-12-02 코드 계산값): 시트 열기 = 위 목록 GET 단건(commentId) 6~7 + 수정 이력 GET 3~4. 쓰기 라우트(…/[commentId]·bulk·content·hard-delete)는 관리자 드문 요청이라 미등록 — 계산 내역 docs/request-budget-ssot.md §4-5 */
  /** 정보 공유 어드민 작성자 목록 (2026-12-02 코드 계산값 · 탭 건수 E10): 권한 확인 2 + 목록 함수 1 + 탭 숫자 3(같은 함수 1행, 목록과 병렬) = 6 */
  "/api/admin/community/members": 6.0,
  /**
   * 정보 공유 신고 처리함 목록 JSON (2026-12-02 신규 · CSV 내보내기 C13, 화면과 같은 함수): 권한 확인 2 + 묶음 함수 1 + 대표 신고 1 +
   * 글 1 + 댓글 1 + 부모 글 0~1 + 주제 이름 1 + 표시 이름 1 = 8~9
   */
  "/api/admin/community/reports": 9.0,
  /**
   * 정보 공유 이의신청 목록 (2026-12-02 신규 · 4단계 C10 · 코드 계산값): 권한 확인 2 + 탭 건수·페이지 DB 함수 1 + 문의·판정 2(병렬) +
   * 제재 0~1 + 원 신고 0~1 + 글 0~1 + 댓글 0~1 + 표시 이름 1 + 판정자 이름 0~1 = 6~11. 판정 POST(…/[caseId]/decide)는 관리자 드문 요청이라 미등록.
   */
  "/api/admin/community/appeals": 11.0,
  /**
   * 모임 목록 (2026-12-02 코드 계산값 · 탭 건수 E10): 권한 확인 2 + 검색어 모임장 후보 0~1 + 신고 수 하한 스캔 0~1 + 목록 1 +
   * 필터 선택지 2 + 모임장·카테고리·신고 수 3 + 탭 숫자 7(목록과 병렬) = 15~17. `format=csv`(감사 기록, 100행마다 4) 는 드문 요청이라 계산에서 뺌.
   */
  "/api/admin/moim/moims": 17.0,
  /**
   * 모임 신고 목록 (2026-12-02 코드 계산값 · 탭 건수 E10): 목록 보기 = 권한 확인 2 + 목록 1 + 신고자·모임 이름 2 + 탭 숫자 4 = 9 ·
   * 묶음 보기 8 · 메신저 보기 = 2 + 목록 1 + 방→모임 3 + 사람·모임 이름 2 + 탭 숫자 4 = 12 (모임 필터가 걸리면 방 찾기 +2~4).
   * 4단계 C12 검색(`q`, 검색어가 있을 때만): 후보 찾기 +2(모임 이름·신고자, 병렬) → 목록 보기 11 · 묶음 10 · 메신저 보기 +방 찾기 2 = 16.
   * 기본 화면(검색어 없음)은 그대로라 값은 그대로 둔다 — 7일 운영 평균으로 확인(검색이 잦아 넘으면 보고).
   */
  "/api/admin/moim/reports": 12.0,
  /*
   * 2026-12-02 DIPICK 어드민 최종 감사 C-15 — 예산 표에 없던 DIPICK 목록·갱신 라우트 등록.
   * 값 = 같은 PR 수정 뒤 요청 1회 Supabase 호출 수의 **코드 추정(보수적)** · 권한 확인 2 포함 · 운영 측정 전 → 7일 뒤 Vercel 값으로 내리기만.
   * 계산 내역은 docs/request-budget-ssot.md §4 「2026-12-02 DIPICK 최종 감사」.
   */
  /** 상황판 요약: 권한 2 + 대시보드·점검 RPC 2(15초 공용 캐시 — 적중 시 0) + 자동 조치 숫자 2(동시) = 최대 6 · 화면은 60초마다만 */
  "/api/admin/ops-console/summary": 6.0,
  /** 상황판 대기열: 권한 2 + 대기열 RPC 1 = 3 (15초마다 · 10분 무입력 멈춤) */
  "/api/admin/ops-console/queue": 3.0,
  /** 배달 경고: 권한 2 + 규칙 1 + 경고 1 + 요약 DB 함수 1(함수 없을 때만 예전 5) + 매장·주문·관리자 이름 3 = 8 */
  "/api/admin/delivery-operation-alerts": 8.0,
  /** 2026-12-03 수동 「지금 동기화」 POST — 코드 계산: 권한 2 + `delivery_alert_sync_tick` 1 + 감사 기록 1 = 4 (예전: 동기화·자동 조치 따로 2 → 1) */
  "/api/admin/delivery-operation-alerts/sync": 4.0,
  /** 배달 통계: 권한 2 + 대시보드 RPC 1 + 점검 RPC 1 = 4 (+ 여유 1) */
  "/api/admin/stats/delivery-operations": 5.0,
  /** 주문 목록·처리 필요 주문: 권한 2 + 목록 RPC 1 + 숫자 0~1 = 4 */
  "/api/admin/store-orders/ops": 4.0,
  /** 주문 요약: 권한 2 + 요약 RPC 1~3(전체 범위 = 3) = 5 */
  "/api/admin/store-orders/ops/summary": 5.0,
  /** 입점 심사 목록: 권한 2 + 매장 1 + 신청자·업종·주제·사진 등 보강 최대 9 = 12 */
  "/api/admin/stores": 12.0,
  /** 매장 운영 목록: 권한 2 + 매장 전체 훑기(매장·영업시간·판매 권한·주문 수·정산·신고 등) 최대 12 = 14 */
  "/api/admin/business/ops-list": 14.0,
  /** 수수료 장부: 권한 2 + 장부·개요·주문 제한 설정·내역·지급할 금액 동시 최대 10 = 12 */
  "/api/admin/store-commission-ledger": 12.0,
  /** 장부 점검: 권한 2 + 점검 함수 1~2 = 4 */
  "/api/admin/store-commission-ledger/integrity": 4.0,
  /** 지급할 금액: 권한 2 + 목록 1 + 매장 이름 1 = 4 */
  "/api/admin/store-commission-ledger/payable": 4.0,
  /** 메뉴·상품 검수: 권한 2 + 목록 1 + 매장·옵션·신고 보강 최대 3 = 6 */
  "/api/admin/store-products": 6.0,
  /** 매장 신고: 권한 2 + 신고 1 + 매장·상품·리뷰·신고자 이름 최대 5 = 8 */
  "/api/admin/store-reports": 8.0,
  /** 리뷰 관리: 권한 2 + 리뷰 1 + 매장·작성자·주문 보강 최대 3 = 6 */
  "/api/admin/store-reviews": 6.0,
  /**
   * 매장 문의: 권한 2 + 문의 1 + 매장·작성자·관리자(답한 사람 판정, 지금 사장님이 아닌 답변이 있을 때만) 보강 최대 3 = 6.
   * 검색(q) = 이름 맞는 매장 1회가 이름·사장님 칸까지 받아 매장 보강을 대신한다 (줄 매장이 모두 그 안이면 보강 0 —
   * 재감사 2026-12-03). 내용만 맞은 다른 매장 줄 + 관리자 판정이 함께 필요한 검색 1쪽만 7 (드묾 · 평균 상한 6 유지).
   */
  "/api/admin/store-inquiries": 6.0,
  /**
   * 어드민 감사 5단계 G1 매장 배너·공지 (코드 계산, 운영 측정 전 · 7일 뒤 Vercel 값으로 내리기만):
   * GET 권한 2 + 목록 1 = 3 · 숨김 권한 2 + 행 1 + 쓰기 1 + 감사 1 + 매장 주소 1 = 6 (쓰기는 드묾).
   * 삭제(재감사 2026-12-03): 권한 2 + 행·매장 주소 1(`stores(slug)` 끼워 받기) + 삭제 1 + 사진 정리 0~1 + 감사 1 = 5~6
   * (예전 사진 있을 때 7 — 매장 주소 따로 1회).
   */
  "/api/admin/stores/[id]/banners": 6.0,
  "/api/admin/stores/[id]/notices": 6.0,
  /** G3 매장 문의 종료·관리자 답변: 권한 2 + 문의 1 + 쓰기 1 + 감사 1 + 사장님 id 1 = 6 */
  "/api/admin/store-inquiries/[id]": 6.0,
  /** 사장님 알림 설정 읽기 전용: 권한 2 + 매장 1 + 설정 1 = 4 */
  "/api/admin/stores/[id]/owner-notification-settings": 4.0,
  /** 라이더: 권한 2 + 라이더 1 + 배달 1 + 보강 1 = 5 */
  "/api/admin/delivery-riders": 5.0,
  /** 수수료 정책: 권한 2 + 정책·매장·업종·개별 수수료 등 최대 8 = 10 */
  "/api/admin/store-fee-policies": 10.0,
  /**
   * 재감사 v2 §5-8 (2026-12-04): 운영 7일 11.67 > 10. 2중 가드(isRouteAdmin + requireAdminApiActor) → 공통 가드 1번
   * (인증 1 + DB 함수 1) · 매장 이름 붙여 받기. 코드 계산: 개요 2 + 데이터 7 = 9 · 매장 탭 2 + 2 = 4 → 9.0 (7일 뒤 운영 값으로 내리기만)
   */
  "/api/admin/store-fee-policies/overview": 9.0,
  /** 출시 점검: 권한 2 + 기능 감지·저장소·점검 RPC·자동 조치 설정·숫자 3·수동 점검 = 8(동시 · 감사 C-14) = 10 */
  "/api/admin/delivery-release-gate": 10.0,
  /** 주문 기본값: 권한 2 + 설정 값·DB 키·알림음·행 버전 4묶음(동시 · 감사 C-14, 묶음당 1~2) = 최대 8 */
  "/api/admin/commerce-settings": 8.0,
  /** 배달 거리 설정: 권한 2 + 설정 1~2 + 행 버전 1 = 최대 6 (여유 포함) */
  "/api/admin/delivery/settings": 6.0,
  /** 배달 거리 화면 매장 목록(가벼운 전용): 권한 2 + 매장 목록·수 1 = 3 (감사 C-3 · T-15) */
  "/api/admin/delivery/distance-stores": 3.0,
  /**
   * 어드민 마켓 최종 감사 §5 (2026-12-02 · 코드 계산, 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만).
   * 마켓 대시보드: 권한 2 + 사전 조회 주제 1(판매완료 노출 기간 = 설정 공유 캐시) + 게시물 탭 13 + 홍보 집계 1 + 처리 대기·기간 12 +
   * 분포 2 + 최근 조치 1 + 마켓 칸 15(분쟁 수·글 id 1 + 분쟁 글 제목 1 + 탈퇴 회원 노출 계산 열 1 + 판매완료 노출 2 + 이의신청 1 +
   * 삭제 겹침 1 + 완료 1 + 구매자 없음 1 + 새 채팅 1 + 채팅 신고 DB 함수 1 + 신고 범위 4) = 47, 단계 약 11 → 3.
   * 예전 약 56(같은 신고 합계 2 · 분쟁 수 따로 · 탈퇴 회원 판정 거래글 전체·profiles 읽기 · 채팅 신고 큐 페이지 최대 50).
   * 기간 무관 값 60초 공유(설계 §5 「약 30」)는 이 값에 넣지 않았다.
   */
  "/api/admin/trade/overview": 47.0,
  /** 거래 신고 목록: 권한 2 + 목록 1 + 탭 건수 4 + 위 탭 건수 2 + 거래글 0~1 + 회원 이름 1 = 10~11 · `counts=0`(회원 상세 옆 칸) = 4~5 (코드 계산, 운영 측정 전) */
  "/api/admin/trade/reports": 11.0,
  /* 아래 5개 = 다른 작업 묶음이 고치는 라우트 — 설계 §5 「수정 후」 값으로 등록 (코드 계산, 운영 측정 전 · 7일 뒤 Vercel 값으로 내리기만) */
  /** 게시물 목록: 첫 화면 약 22 · 쪽·정렬 이동 약 10 (설계 §5) */
  "/api/admin/trade/posts": 22.0,
  /** 게시물 상세: 11~14 (판매자 회원 1번·완료 시각 같이, 설계 §5) */
  "/api/admin/trade/posts/[id]": 14.0,
  /** 거래 내역: 15~19 (신고 확인 1단계·회원 1번, 이름 거름 = DB 함수 1번, 설계 §5) */
  "/api/admin/trade-flow": 19.0,
  /** 후기 목록: 7~8 (빠진 글 한 번에·회원 1번, 설계 §5) */
  "/api/admin/transaction-reviews": 8.0,
  /** 회원 상세 거래 탭: 탭 열 때만 약 20 (설계 §5 — 안 연 탭은 부르지 않음) */
  "/api/admin/trade/members/[id]/trade": 20.0,
  "/api/cron/stores-discovery-schedule-transitions": 1.8,
  "/api/community-messenger/store-profile-thumbnail": 2.0,
  "/api/community-messenger/relations/privacy-lists": 2.1,
  "/api/community-messenger/monitoring/events": 0.9,
  "/api/moim/rooms": 2.6,
  "/api/me/signup-status": 1.9,
  /** 2026-11-24 채팅 영상 고아 정리(하루 1회) — 후보 RPC 1 + 삭제 1 + 감사 1(삭제 있을 때만). 실측 전 계산값 */
  "/api/cron/messenger-video-orphan-gc": 3.0,
  /** 2026-11-30 인트로 초안 고아 정리(하루 1회) — 저장소 목록 1 + 초안 문서 1 + 삭제 1 + 감사 1(삭제 있을 때만). 실측 전 계산값 */
  "/api/cron/launch-intro-drafts-gc": 4.0,
  /**
   * 2026-12-04 어드민 감사 8단계 R1·R3 — 기록 자동 정리(하루 1회). 실측 전 코드 계산 최대값:
   * 표 13개(재감사 v2 §2-7 로 3개 + 2026-12-05 미결정 권장안 notification_logs·recommendation_alert_events 2개 추가) —
   * 일반 12 × (대상 수 1 + 상한 넘을 때 경계 1 + 삭제 1) + 감사 기록(대상 수 1 + 이동 함수 1) = 38
   * + 백업 목록 1 + 미등록 백업 대조 1(§2-4) + 이미 보낸 백업 알림 조회 1 + 실행 기록 1 = 42. 시험 실행(기본)은 13 + 2 + 1 = 16 (시험 고정:
   * `app/api/cron/data-retention/__tests__/data-retention-call-budget.test.ts`). 새 백업 알림이 있는 날만 알림 만들기 호출이 더 붙는다.
   * 7일 뒤 Vercel 값으로 내린다.
   */
  "/api/cron/data-retention": 42.0,
  /** 2026-12-04 PT2 포인트 자동 만료(하루 1회) — 정책 1 + 만료일 없는 적립 수 1(재감사 v2 §2-2) + (시험: 적립분 1 · 회원 이름 안 읽음 | 실행: DB 함수 1) + 감사 1 = 최대 4. 실측 전 계산값 */
  "/api/cron/point-expire": 4.0,
  /**
   * 2026-11-28 관심이웃 전체 수정 설계 v2 §5-2 — 관심이웃·차단 관계 조회를 한 요청으로(예전 GET 2개). 실측 전 코드 계산 최대값:
   * 회원 확인 0~1(getClaims 로컬 우선) + 세션 확인(프로필 1 + 세션 등록 0~2) + 관심이웃 1 + 차단 1 = 최대 6. 7일 뒤 Vercel 값으로 내린다.
   */
  "/api/community/user-relation": 6.0,
  /**
   * 2026-11-28 같은 설계 — 관심이웃 추가·해제(POST 만 남음). 예전 조회 4개(기존 행·프로필·차단·개수) → DB 함수 1.
   * 회원 확인 0~1 + 가입 확인(추가만, 쓰기 게이트 스냅샷 1~2) + RPC 1 = 최대 4. 7일 뒤 Vercel 값으로 내린다.
   */
  "/api/community/neighbor-relations": 4.0,
  /**
   * 재감사 v2 §5-8 (2026-12-04) — 요청당 5회 넘는데 예산이 없던 어드민·cron 라우트 등록(감사 P16: 하루 1,000호출 미만이면 감시에 안 잡혔다).
   * 값 = 운영 계수기 7일(2026-11-27 11시~12-04 11시 UTC, `lib/perf/fixtures/supabase-route-rollup-7d-2026-12-04.json`) 요청당 평균을 올림한 현재값.
   * 설계값이 아니라 기준선 — 줄이는 PR 에서 낮춘다. 이번에 줄인 라우트는 줄인 값(주석). 검사: `request-budget-registry-coverage.test.ts`.
   * 요청 수가 적은(30 미만) 라우트는 7일 평균으로 판정(§5-9 `ROUTE_BUDGET_LOW_SAMPLE_MIN_REQUESTS_7D`).
   */
  /** 7일 684/27 = 25.33 */
  "/admin/community": 26.0,
  /** 7일 17/3 = 5.67 */
  "/admin/community/sections": 6.0,
  /** 7일 42/5 = 8.40 */
  "/admin/community/topics": 9.0,
  /** 7일 368/16 = 23.00 */
  "/admin/delivery": 23.0,
  /** §5-5 방 상태 칸 count 21 → DB 함수 `admin_messenger_room_counts` 1 (예전 운영 37.2) */
  "/admin/messenger": 18.0,
  /** 7일 103/10 = 10.30 */
  "/api/admin/ads-console/action": 11.0,
  /** 7일 21/3 = 7.00 */
  "/api/admin/ads-console/payments": 7.0,
  /** 7일 304/19 = 16.00 */
  "/api/admin/ads-console/placements": 16.0,
  /** 7일 134/7 = 19.14 */
  "/api/admin/ads-console/update": 20.0,
  /** 7일 93/9 = 10.33 */
  "/api/admin/advertising/placement-inventory": 11.0,
  /** 7일 68/4 = 17.00 */
  "/api/admin/app-entry/overview": 17.0,
  /** 7일 68/1 = 68.00 */
  "/api/admin/chat/report-queue/action": 68.0,
  /** 7일 14/2 = 7.00 */
  "/api/admin/chat/rooms": 7.0,
  /** 7일 15/1 = 15.00 */
  "/api/admin/chat/rooms/[id]": 15.0,
  /** 7일 50/2 = 25.00 */
  "/api/admin/chats": 25.0,
  /** 7일 35/5 = 7.00 */
  "/api/admin/chats/trade-legacy": 7.0,
  /** 7일 132/23 = 5.74 */
  "/api/admin/community-messenger/rooms": 6.0,
  /** 7일 445/27 = 16.48 */
  "/api/admin/community-messenger/rooms/[id]": 17.0,
  /** 7일 40/2 = 20.00 */
  "/api/admin/community-messenger/rooms/[id]/action": 20.0,
  /** 7일 175/17 = 10.29 */
  "/api/admin/community/engine/posts/[postId]": 11.0,
  /** 7일 11/2 = 5.50 */
  "/api/admin/community/sections/[id]": 6.0,
  /** 7일 16/2 = 8.00 */
  "/api/admin/delivery-ads/commercial": 8.0,
  /** 7일 11/1 = 11.00 */
  "/api/admin/delivery-launch": 11.0,
  /** 7일 32/4 = 8.00 */
  "/api/admin/gift-certificates/ops-summary": 8.0,
  /** 7일 19/3 = 6.33 */
  "/api/admin/home-layout": 7.0,
  /** 7일 64/11 = 5.82 */
  "/api/admin/launch-intro/pool": 6.0,
  /** 7일 11/2 = 5.50 */
  "/api/admin/launch-intro/pool/[creativeId]": 6.0,
  /** 7일 738/144 = 5.12 */
  "/api/admin/member-notes": 6.0,
  /** 7일 40/3 = 13.33 */
  "/api/admin/messenger/contacts-settings": 14.0,
  /** 7일 60/10 = 6.00 */
  "/api/admin/messenger/contacts/users/[userId]": 6.0,
  /** 7일 94/13 = 7.23 */
  "/api/admin/moim/moims/[moimId]": 8.0,
  /** 7일 42/2 = 21.00 */
  "/api/admin/moim/moims/[moimId]/lifecycle": 21.0,
  /** 7일 21/1 = 21.00 */
  "/api/admin/moim/moims/[moimId]/sanctions": 21.0,
  /** 7일 10/1 = 10.00 */
  "/api/admin/moim/reports/[reportId]": 10.0,
  /** §5-5 분류 숫자 5 + 탭 숫자 4(count 9) → DB 함수 `admin_notification_campaign_list_counts` 1 (예전 운영 14.6) */
  "/api/admin/notification-campaigns": 7.0,
  /** 12-03 수정 뒤 운영 4.33/요청(감사 area3 §6) — 7일 평균 143 은 고치기 전 12-02 값 */
  "/api/admin/notification-campaigns/audience-preview": 5.0,
  /** 7일 14/2 = 7.00 */
  "/api/admin/platform-popup-campaigns": 7.0,
  /** 7일 73/11 = 6.64 */
  "/api/admin/platform-popup-campaigns/[campaignId]": 7.0,
  /** 7일 14/2 = 7.00 */
  "/api/admin/platform-popup-campaigns/[campaignId]/creative": 7.0,
  /** §5-5 관리자마다 auth getUserById(N+1) → DB 함수 `admin_auth_last_sign_in` 1: 권한 2 + 읽기 3 = 5 (예전 운영 9.0) */
  "/api/admin/staff": 5.0,
  /** 7일 20/3 = 6.67 */
  "/api/admin/startup-config": 7.0,
  /** 7일 44/5 = 8.80 */
  "/api/admin/store-coupons": 9.0,
  /** 7일 7/1 = 7.00 */
  "/api/admin/stores-home-shelves": 7.0,
  /** 7일 19/1 = 19.00 */
  "/api/admin/stores/[id]/hub-summary": 19.0,
  /** 7일 9/1 = 9.00 */
  "/api/admin/stores/delivery-menus": 9.0,
  /** 7일 6/1 = 6.00 */
  "/api/admin/stores/partner-agreements": 6.0,
  /** 7일 48/4 = 12.00 */
  "/api/admin/system/data-reset/summary": 12.0,
  /** 7일 29/1 = 29.00 */
  "/api/admin/trade-flow/confirm-buyer": 29.0,
  /** §5-5 칩 숫자 7개 → DB 함수 `admin_member_list_counts` 1 · 관리자 역할 두 번째 읽기 제거 · 독립 읽기 동시: 가짜 DB 시험 16 → 8 + 권한 2 = 10 (예전 운영 17.7) */
  "/api/admin/users": 10.0,
  /** 7일 148/16 = 9.25 */
  "/api/admin/users/[id]": 10.0,
  /** 7일 113/7 = 16.14 */
  "/api/admin/users/[id]/delete": 17.0,
  /** 7일 46/8 = 5.75 */
  "/api/admin/users/[id]/ops-history": 6.0,
  /** 7일 123/6 = 20.50 */
  "/api/admin/users/[id]/overview": 21.0,
  /** 7일 6/1 = 6.00 */
  "/api/admin/users/[id]/phone-verification": 6.0,
  /** 7일 398/20 = 19.90 */
  "/api/cron/app-releases-sync": 20.0,
  /** 7일 803/7 = 114.71 */
  "/api/cron/crew-rep-daily-recompute": 115.0,
  /** 7일 317/4 = 79.25 */
  "/api/cron/request-budget-watch": 80.0,
  /** 7일 150/18 = 8.33 */
  "/api/cron/store-currency-recognition-reconcile": 9.0,
  /** 7일 962/7 = 137.43 */
  "/api/cron/store-product-images-orphan-gc": 138.0,
};

/**
 * 2026-11-22 — 받는 사람 수에 비례하는 동작(보내기)의 예산: 「요청 1번당 + 단위 1개당」.
 * 키 = 라우트 + `@표지`(계수기 `tagSupabaseCallRequest`), 예: `"/api/community-messenger/rooms/[roomId]/messages@post"`.
 * 판정: 호출 > (perRequest × 요청 + perUnit × 단위 합) × 경보 배수. 단위 = `addSupabaseCallRequestUnits`(보내기 = 받는 사람 수).
 * 새로 나뉜 키라 값 없이 시작 — 7일 실측 뒤 넣는다(설계 M-6). 값 없는 동안은 `unbudgeted_route` 판정.
 */
export const ROUTE_SUPABASE_CALL_UNIT_BUDGET: Readonly<Record<string, { perRequest: number; perUnit: number }>> = {};

/** 라우트 1회당 호출 수가 예산 × 이 값을 넘으면 경보 */
export const ROUTE_BUDGET_ALERT_FACTOR = 1.2;

/** 하루 Supabase 호출 합계가 직전 7일 중앙값 × 이 값을 넘으면 경보 */
export const DAILY_TOTAL_ALERT_FACTOR = 1.5;

/** 직전 비교 일수 */
export const DAILY_TOTAL_BASELINE_DAYS = 7;

/** 예산이 없는 라우트가 하루 이 값 이상 Supabase 를 부르면 경보(새 라우트 등록 누락 감지) */
export const UNBUDGETED_ROUTE_DAILY_CALL_ALERT = 1_000;

/** 24시간 판정에 쓸 최소 요청 수 — 이보다 적으면 아래 7일 판정으로 넘긴다 */
export const ROUTE_BUDGET_MIN_REQUESTS = 30;

/**
 * 재감사 v2 §5-9 — 저빈도 라우트(어드민·cron: 하루 요청 30회 미만) 판정.
 * 24시간 요청이 `ROUTE_BUDGET_MIN_REQUESTS` 미만이면 7일 합계의 요청당 호출 수로 판정한다.
 * 최소 표본 = 7일 요청 3회: 어드민 처리기는 요청마다 호출 수가 거의 고정(고정 fan-out)이라 3회 평균이 흔들리지 않고,
 * 하루 1회 cron 도 7일이면 7회라 판정 대상이 된다. (예전: 30회 미만이면 영원히 판정 제외 → 예산 초과 3개도 경보 0)
 */
export const ROUTE_BUDGET_LOW_SAMPLE_MIN_REQUESTS_7D = 3;

/**
 * 예산이 없는 라우트의 요청당 호출 경보 기준 — CI 검사 「요청당 5회 초과 라우트는 예산 등록 필수」와 같은 값.
 * 하루 1,000건 미만인 새 라우트도 요청당 이 값을 넘으면(7일 표본 기준) 경보한다.
 */
export const UNBUDGETED_ROUTE_PER_REQUEST_ALERT = 5;

export function routeSupabaseCallBudget(route: string): number | null {
  const v = ROUTE_SUPABASE_CALL_BUDGET[route];
  return typeof v === "number" ? v : null;
}
