import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import reactHooks from "eslint-plugin-react-hooks";

const DOMAIN_LIST_RESTRICTED_MESSAGE =
  "Deleted (Domain list authority). Use Domain canary patch / applyHomeListPatch only.";
const DOMAIN_LIST_RESTRICTED_PATHS = [
  { name: "@/lib/chat-domain/list/dual-write-domain-list-from-rooms", message: DOMAIN_LIST_RESTRICTED_MESSAGE },
];
const DOMAIN_LIST_RESTRICTED_PATTERNS = [
  { group: ["**/dual-write-domain-list-from-rooms*"], message: DOMAIN_LIST_RESTRICTED_MESSAGE },
];

/**
 * Lint policy (점진적 품질): 레거시 대량 수정 없이 CI를 녹이고, 경고는 로그로 남김.
 * - any·effect 내 setState 등은 신규 코드에서도 가능하면 피할 것
 * - 전부 에러로 끌어올릴 때: `npm run lint:strict`
 */
const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/static-components": "warn",
      /** Next 16 compiler rules — 레거시 ref sync·RSC perf 측정은 점진 이전(경고만, `--quiet` CI 통과). */
      "react-hooks/refs": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/rules-of-hooks": "warn",
      "react-hooks/immutability": "warn",
    },
  },
  {
    files: ["next.config.js", "postcss.config.*", "tailwind.config.*"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".next-*/**",
    ".tmp-*/**",
    ".tmp/**",
    "tmp/**",
    ".tsbuild/**",
    "Users/**",
    ".vercel/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".qa-logs/**",
    ".worktrees/**",
    ".recovery/**",
  ]),
  {
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      /**
       * 마운트 시 데이터 로딩(setState)은 널리 쓰이는 패턴이다.
       * React Compiler/Suspense로 단계적 이전할 때까지 과도한 오탑로를 줄인다.
       */
      "react-hooks/set-state-in-effect": "off",
      /** 점진적 타이핑: any는 경고로 두고 신규 코드부터 좁힌다. */
      "@typescript-eslint/no-explicit-any": "warn",
      /** 의존성 배열은 팀 리뷰로 다루고, 빌드 게이트는 오류만 막는다. */
      "react-hooks/exhaustive-deps": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["next.config.js", "**/*.config.js", "**/*.config.cjs", "scripts/**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  /**
   * Phase2 room view는 Context로 묶인 ViewModel(`vm`)에 ref·state·handler가 함께 있어,
   * `react-hooks/refs`가 JSX의 `ref={vm.*Ref}`·`value={vm.*}` 등을 전부 “렌더 중 ref 접근”으로 오탐한다.
   * (실제로는 ref 콜백에 객체를 넘기는 정상 패턴이다.)
   * `ConnectedVideoView` 도 ViewModel에 `pipRef` 등 RefObject 를 넘기는 동일 패턴으로 오탐한다.
   */
  {
    files: ["components/community-messenger/room/phase2/**/*.tsx", "components/messenger/call/ConnectedVideoView.tsx"],
    rules: {
      "react-hooks/refs": "off",
    },
  },
  /**
   * Domain list authority — dual-write paint path deleted; forbid resurrection via import.
   */
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { paths: DOMAIN_LIST_RESTRICTED_PATHS, patterns: DOMAIN_LIST_RESTRICTED_PATTERNS }],
    },
  },
  /**
   * 어드민 재감사 v2 §2-8 — 어드민·cron 의 환경변수 켜기 판정은 `isEnvFlagOn()`(`lib/env/env-flag.ts`) 하나로.
   * `process.env.X === "1"` · `env.X?.trim() === "1"` 같은 직접 비교 금지(trim 누락으로 조용히 꺼지는 재발 방지).
   * NODE_ENV·NEXT_PUBLIC_*(브라우저 묶음에 직접 접근으로만 박힘)는 대상 아님. 푸시 경로는 통화·푸시 단독 PR(§9)에서 옮긴다.
   * 시험: `lib/env/__tests__/env-flag.test.ts`.
   */
  {
    files: [
      "app/api/admin/**/*.{ts,tsx}",
      "app/api/cron/**/*.{ts,tsx}",
      "app/admin/**/*.{ts,tsx}",
      "lib/admin/**/*.{ts,tsx}",
      "components/admin/**/*.{ts,tsx}",
      "lib/data-retention/**/*.{ts,tsx}",
      "lib/points/**/*.{ts,tsx}",
      "lib/app-releases/**/*.{ts,tsx}",
      "lib/stores/store-product-images-orphan-gc.ts",
    ],
    ignores: ["app/api/admin/push/**", "**/__tests__/**", "**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "BinaryExpression[operator=/^[!=]==?$/][right.value=/^(1|0|true|false)$/] > MemberExpression.left[property.name=/^(?!NODE_ENV$|NEXT_PUBLIC_)[A-Z][A-Z0-9_]*$/]:matches([object.name='env'], [object.property.name='env'])",
          message: "환경변수 켜기 판정은 isEnvFlagOn(\"X\") (lib/env/env-flag.ts) 로 — 직접 비교 금지 (재감사 v2 §2-8)",
        },
        {
          selector:
            "BinaryExpression[operator=/^[!=]==?$/][right.value=/^(1|0|true|false)$/] > ChainExpression.left MemberExpression[property.name=/^(?!NODE_ENV$|NEXT_PUBLIC_)[A-Z][A-Z0-9_]*$/]:matches([object.name='env'], [object.property.name='env'])",
          message: "환경변수 켜기 판정은 isEnvFlagOn(\"X\") (lib/env/env-flag.ts) 로 — 직접 비교 금지 (재감사 v2 §2-8)",
        },
      ],
    },
  },
  /**
   * 내정보 공통 부품(`components/mypage/ds`)은 내정보 전용 — 관리자 화면 import 금지
   * (내정보 최종 설계 Part A §1.2, v2 §7.3). flat config 는 규칙 옵션을 합치지 않으므로 위 제한을 함께 둔다.
   */
  {
    files: ["components/admin/**/*.{ts,tsx}", "app/admin/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: DOMAIN_LIST_RESTRICTED_PATHS,
          patterns: [
            ...DOMAIN_LIST_RESTRICTED_PATTERNS,
            {
              group: ["@/components/mypage/ds", "@/components/mypage/ds/*", "**/components/mypage/ds", "**/components/mypage/ds/*"],
              message: "내정보 전용 부품(components/mypage/ds)은 관리자 화면에서 import 금지 — Admin 컴포넌트를 사용하세요.",
            },
          ],
        },
      ],
    },
  },
]);

export default eslintConfig;
