/** Next가 항상 web 폴더를 기준으로 모듈을 찾도록 함 */
const path = require("path");
const withBundleAnalyzer = require("@next/bundle-analyzer")({
  enabled: process.env.ANALYZE === "true",
});

const webDir = __dirname;

/**
 * Next 16 + Windows: `distDir` 에 절대 경로를 넣으면 내부에서 프로젝트 루트와 잘못 합쳐질 수 있음.
 * 같은 드라이브면 프로젝트 기준 상대 경로로 바꾼다.
 *
 * 주의: `distDir` 을 프로젝트 루트 밖(예: %LOCALAPPDATA%)에 두면 dev 서버 번들이
 * `react/jsx-runtime` 등을 찾지 못하는 경우가 있어 자동 기본값으로 쓰지 않는다.
 * -4094 완화는 `scripts/next-dev.cjs` 의 Webpack 폴링·직렬 모드 + 저장소를 OneDrive 밖에 두기 등으로 처리.
 */
function distDirRelativeToProject(absoluteDir) {
  const rel = path.relative(webDir, absoluteDir);
  return path.isAbsolute(rel) ? absoluteDir : rel;
}

function resolveDistDirForNextConfig() {
  const raw = process.env.NEXT_DIST_DIR?.trim();
  if (!raw) return undefined;
  const resolvedAbs = path.isAbsolute(raw) ? raw : path.join(webDir, raw);
  if (process.platform === "win32") {
    const rel = distDirRelativeToProject(resolvedAbs);
    process.env.NEXT_DIST_DIR = rel;
    return rel;
  }
  return path.isAbsolute(raw) ? raw : path.join(webDir, raw);
}

const resolvedDistDir = resolveDistDirForNextConfig();

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(resolvedDistDir ? { distDir: resolvedDistDir } : {}),
  /**
   * Vercel serverless 함수 번들에서 perf QA·네이티브 산출물 제외
   * (git 에 남아 있어도 함수 번들·업로드에서 제외)
   */
  outputFileTracingExcludes: {
    "*": [
      "./docs/perf/**",
      "./dist/apk/**",
      "./android/**",
      "./ios/**",
      "./benchmark-runs/**",
    ],
  },
  experimental: {
    /**
     * Webpack 빌드 시 메모리 피크 완화(큰 앱 dev/build 공통). 기존 experimental 과 병합 유지.
     * @see https://nextjs.org/docs/app/api-reference/config/next-config-js/webpackMemoryOptimizations
     */
    webpackMemoryOptimizations: true,
    /**
     * 클라이언트 라우터 캐시 TTL — 기본 dynamic: 0 은 매 탭 전환마다 서버 왕복.
     * 5분으로 올려 prefetch 된 RSC 를 재활용, 탭 전환 즉시 렌더.
     */
    staleTimes: {
      dynamic: 300,
      static: 600,
    },
    /** named export 트리가 커질 때 클라이언트 청크 슬림 */
    optimizePackageImports: [
      "@tanstack/react-virtual",
      "zustand",
      "@supabase/supabase-js",
    ],
  },
  /** Vercel 빌드 시 클라이언트에서도 Preview/Production 구분 (deploy-surface.ts) */
  env: {
    NEXT_PUBLIC_VERCEL_ENV: process.env.VERCEL_ENV ?? "",
    /** 내정보 버전 화면 — 웹 배포 커밋 7자리 (네이티브 버전과 구분 표시) */
    NEXT_PUBLIC_WEB_DEPLOY_SHA: (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7),
    /** Dev Stability Pack — 클라 번들 인라인용. `DEV_SAFE_MODE` 또는 `NEXT_PUBLIC_DEV_SAFE_MODE` 어느 쪽이든 1이면 1 */
    NEXT_PUBLIC_DEV_SAFE_MODE:
      process.env.NODE_ENV === "development" &&
      (process.env.DEV_SAFE_MODE === "1" || process.env.NEXT_PUBLIC_DEV_SAFE_MODE === "1")
        ? "1"
        : "0",
  },
  images: {
    /**
     * 허용 출처 단일 목록 — 프로필 사진 표시 판정(`lib/profile/resolve-profile-image-src.ts`)과 공유.
     * Supabase Storage · SNS OAuth 프로필(구글·카카오·네이버) · 로컬 `supabase start`(http 127.0.0.1/localhost).
     * 원격 http 는 추가하지 않는다(https 만 · 혼합 콘텐츠 금지).
     */
    remotePatterns: require("./config/image-remote-patterns.json"),
  },
  /**
   * App CS Slice1 — legacy support stub must be a real HTTP redirect.
   * `redirect()` in RSC alone returns 200 + NEXT_REDIRECT digest (CSR bailout),
   * so Capacitor WebView / CDP stay on /mypage/section/settings/support.
   */
  async redirects() {
    return [
      {
        source: "/mypage/section/settings/support",
        destination: "/mypage/customer-center",
        permanent: false,
      },
      /** 옛 모임 상세 링크(2026-11-12 Owner 지시로 옛 모임 삭제) → 신규 모임 탭 `/moim` (docs/design/moim). */
      { source: "/philife/meetings/:path*", destination: "/moim", permanent: false },
      { source: "/community/meetings/:path*", destination: "/moim", permanent: false },
      /**
       * 레거시 `/market/[slug]` → `/market?category=` (HTTP 307; RSC-only redirect is 200+CSR —
       * `/market/vehicle?q=…` 첫 진입이 클라이언트 전환 중 React #310 으로 깨짐). 원래 쿼리(q·topic·sort 등)는 그대로 붙는다.
       * 실제 하위 경로 sell · location · trade-meet-spot · search(거래 전용 찾기, 재설계 4-1) 는 제외.
       */
      {
        source: "/market/:slug((?!sell$|location$|trade-meet-spot$|search$)[^/]+)",
        destination: "/market?category=:slug",
        permanent: false,
      },
      /**
       * 거래 D (Owner 2026-10-28) — 위치 화면 3장(`/market/location`·`/distance`·`/search`)은 📍 시트 하나로 바뀌었다.
       * 옛 주소는 거래 목록으로 보내고 `locSheet=1` 로 시트를 연다(원래 쿼리는 그대로 붙는다).
       */
      {
        source: "/market/location",
        destination: "/market?locSheet=1",
        permanent: false,
      },
      {
        source: "/market/location/:step(distance|search)",
        destination: "/market?locSheet=1",
        permanent: false,
      },
      /**
       * 어드민 옛 주소 이동 표 (어드민 감사 9단계 L6 · 2026-12-04) — 이동만 하던 page.tsx 를 한 곳으로 모았다.
       * HTTP 307(permanent: false)·308(permanent: true)은 옛 화면(redirect·permanentRedirect)과 같다.
       * 쿼리를 조립하던 화면(광고 옛 주소·주문 채팅·데이터 초기화·채팅 유형)은 page.tsx 에 남는다.
       * Next.js redirects 는 요청 쿼리를 도착 주소에 붙인다(도착 주소의 같은 키가 이긴다).
       */
      ...require("./config/admin-legacy-redirects.json").map(({ source, destination, permanent }) => ({
        source,
        destination,
        permanent,
      })),
      /** Slice 5 Activity — legacy list shells → trade hub (HTTP 307; RSC-only redirect is 200+CSR) */
      {
        source: "/mypage/purchases",
        destination: "/community-messenger/trade-chats",
        permanent: false,
      },
      {
        source: "/mypage/trade/purchases",
        destination: "/community-messenger/trade-chats",
        permanent: false,
      },
      /**
       * 거래 X-3 (2026-10-28) — 내 거래 옛 주소는 판매자 관리(`/mypage/products`)로 **한 번에** HTTP 307.
       * RSC `redirect()` 를 여러 번 잇던 경로(`/mypage/trade/reviews` → `/mypage/trade` → `/mypage/trade/sales` → `/mypage/products`)가
       * `mypage/loading.tsx` 스트리밍 뒤 클라이언트 전환으로 처리되며 App Router(`useActionQueue` 의 조건부 `use()`)에서 React #310 으로 깨졌다.
       * page.tsx 는 폴백으로 같은 목적지에 한 번만 redirect 한다.
       */
      {
        source: "/mypage/trade",
        destination: "/mypage/products",
        permanent: false,
      },
      {
        source: "/mypage/trade/sales",
        destination: "/mypage/products",
        permanent: false,
      },
      {
        source: "/mypage/trade/reviews",
        destination: "/mypage/products",
        permanent: false,
      },
      {
        source: "/mypage/sales",
        destination: "/mypage/products",
        permanent: false,
      },
      {
        source: "/mypage/reviews",
        destination: "/mypage/products",
        permanent: false,
      },
      {
        source: "/my/reviews",
        destination: "/mypage/products",
        permanent: false,
      },
      /** Slice 6 Account — address / leave parallel shells */
      {
        source: "/mypage/section/settings/address",
        destination: "/mypage/addresses",
        permanent: false,
      },
      {
        source: "/mypage/section/store/address",
        destination: "/mypage/addresses",
        permanent: false,
      },
      {
        source: "/mypage/section/account/account-info",
        destination: "/mypage/account",
        permanent: false,
      },
      {
        source: "/mypage/section/account/profile",
        destination: "/mypage/account",
        permanent: false,
      },
      {
        source: "/account/delete-request",
        destination: "/mypage/section/settings/leave",
        permanent: false,
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          // 검색 결과 → 앱 열기 (Owner 「앱 열기 진행」 2026-12-03): dibay.app 에서만 넓은 AASA(lib/seo/app-link-paths.ts 목록).
          // 옛 주소(samarket.vercel.app)는 기존 파일(/f/* 만) 그대로 — 구 버전 iOS 앱 동작을 바꾸지 않는다.
          source: "/.well-known/apple-app-site-association",
          has: [{ type: "host", value: "dibay.app" }],
          destination: "/.well-known/apple-app-site-association-dibay",
        },
      ],
    };
  },
  async headers() {
    return [
      {
        // 앱 링크 검증 파일 (회원 아이디 v3 §3.6 · 4단계) — Apple 은 JSON 으로 받아야 한다 (확장자 없는 파일)
        source: "/.well-known/apple-app-site-association",
        headers: [{ key: "Content-Type", value: "application/json" }],
      },
      {
        source: "/.well-known/apple-app-site-association-dibay",
        headers: [{ key: "Content-Type", value: "application/json" }],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        // 보안 헤더 — 모든 경로
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // mic/camera: 빈 allowlist `()` 는 1인칭 페이지에서도 getUserMedia 가 막혀 통화가 불가능함.
          // geolocation: 주소 선택(/address/select)·매장 등 동일 출처에서만 사용 (끄면 기기 GPS를 켜도 API가 막힘).
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(self), geolocation=(self)",
          },
          // 클릭재킹 이중 방어
          { key: "X-XSS-Protection", value: "1; mode=block" },
          // HTTPS 배포 환경에서만 (로컬 http 개발은 제외)
          ...(process.env.NODE_ENV === "production" || process.env.VERCEL === "1"
            ? [
                {
                  key: "Strict-Transport-Security",
                  value: "max-age=31536000; includeSubDomains",
                },
              ]
            : []),
        ],
      },
      {
        // API Route — 브라우저가 API 응답을 스니핑하지 않도록 캐시 금지
        source: "/api/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store, no-cache, must-revalidate" },
          // 동일 출처에서만 API 직접 호출 허용 (CSRF 완화)
          // 외부 서비스(Supabase webhook 등)는 별도 검증 로직 사용
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
  /**
   * 타입 검사는 CI 에서 1회만 (Owner 2026-11-12 「빼고 진행」).
   * main 은 PR + `ci-ok` 필수이고, CI `ci:static` 이 `next typegen`(화면·주소 타입) → `typecheck:test`
   * (tsconfig.app.json = tsconfig.build.json 과 같은 파일·옵션, `.next/types` 포함)로 같은 검사를 한다.
   * Vercel `next build` 에서 같은 검사를 다시 하지 않는다 (빌드 214~251초 절감). 계약: verify:deploy-authority.
   */
  typescript: {
    tsconfigPath: "tsconfig.build.json",
    ignoreBuildErrors: true,
  },
  // 개발 모드 시 좌하단 'N' 아이콘 숨김 (에러 발생 시 오버레이만 표시)
  devIndicators: false,
  /**
   * 폰·태블릿에서 `http://<LAN-IP>:3000` 으로 접속 시 `/_next/*` 가 cross-origin 으로 잡혀
   * 경고가 나거나(향후) 차단될 수 있음 — 허용 호스트네임 나열.
   * 추가: `.env.local` 에 `NEXT_DEV_ALLOWED_ORIGINS=192.168.1.5,10.0.0.12` 처럼 쉼표 구분.
   */
  allowedDevOrigins: [
    ...(typeof process.env.NEXT_DEV_ALLOWED_ORIGINS === "string"
      ? process.env.NEXT_DEV_ALLOWED_ORIGINS.split(/[\s,]+/).filter(Boolean)
      : []),
    "192.168.100.7",
  ],
  turbopack: {
    root: webDir,
    resolveAlias: {
      tailwindcss: path.join(webDir, "node_modules", "tailwindcss"),
      "@tailwindcss/postcss": path.join(webDir, "node_modules", "@tailwindcss/postcss"),
    },
  },
  webpack: (config, { dev }) => {
    // Windows UNKNOWN(-4094) open '.next/dev/.../layout.js' =
    // Webpack HMR 이 같은 파일을 읽는 타이밍에 다른 작업이 쓰기/삭제 중(백신·동시 컴파일).
    // 완화: watch 묶기 + `npm run dev` 기본 안정 모드(next-dev.cjs 가 WIN_SERIAL·MEMORY_CACHE 설정).
    if (dev && process.platform === "win32") {
      /**
       * UNKNOWN(-4094) on `open('.next/dev/...')`:
       * 컴파일 출력과 HMR/읽기가 같은 파일에서 겹치거나, Defender 등이 짧게 잠글 때 발생.
       * - aggregateTimeout: 연속 저장을 한 번에 묶어 쓰기·읽기 경합 감소
       * - poll: 네이티브 파일 이벤트 대신 주기 스캔 → 백신·잠금에 덜 민감 (CPU 소폭 증가)
       * 끄기: NEXT_WEBPACK_NO_POLL=1 또는 NEXT_WEBPACK_POLL_MS=0 (기본 폴링 2.5s)
       */
      const noPoll = process.env.NEXT_WEBPACK_NO_POLL === "1";
      const pollRaw = process.env.NEXT_WEBPACK_POLL_MS;
      const pollMs =
        noPoll || pollRaw === "0" || pollRaw === ""
          ? undefined
          : Math.max(200, Number(pollRaw || 2500));
      config.watchOptions = {
        ...(config.watchOptions || {}),
        aggregateTimeout: Math.max(
          800,
          Number(process.env.NEXT_WEBPACK_AGGREGATE_MS || 2000)
        ),
        followSymlinks: false,
        ...(pollMs ? { poll: pollMs } : {}),
      };
      if (process.env.NEXT_WEBPACK_WIN_SERIAL === "1") {
        config.parallelism = 1;
      }
      if (process.env.NEXT_WEBPACK_MEMORY_CACHE === "1") {
        config.cache = { type: "memory" };
      }
    }
    // Webpack 5 resolve에는 `context`가 없음(Next 검증 오류). 모듈 기준은 modules·alias로 유지.
    config.resolve.modules = [path.join(webDir, "node_modules"), "node_modules"];
    config.resolve.alias = {
      ...config.resolve.alias,
      tailwindcss: path.join(webDir, "node_modules", "tailwindcss"),
      "@tailwindcss/postcss": path.join(webDir, "node_modules", "@tailwindcss/postcss"),
    };
    return config;
  },
};

/**
 * 운영 빌드 때만 Supabase 로그인 공개 키를 받아 proxy 번들에 넣는다 (Auth Amendment 2026-12-05 (2)).
 * 실패해도 빌드는 계속된다("" → 런타임은 지금 경로). dev·시험에서는 받지 않는다.
 */
module.exports = async (phase) => {
  const { PHASE_PRODUCTION_BUILD } = require("next/constants");
  const { resolveSupabaseJwksBuildPin } = require("./scripts/build/supabase-jwks-build-pin.cjs");
  const supabaseJwksBuildPin =
    phase === PHASE_PRODUCTION_BUILD && !process.argv.includes("typegen")
      ? await resolveSupabaseJwksBuildPin(process.env)
      : "";
  return withBundleAnalyzer({
    ...nextConfig,
    env: { ...nextConfig.env, SUPABASE_JWKS_BUILD_PIN: supabaseJwksBuildPin },
  });
};
