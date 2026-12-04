/**
 * 어드민 화면 오류 원문 노출 래칫 — 재감사 v2 §6-13·§6-14 (감사 E1·E2 · Owner 「전체 승인」 2026-12-04).
 *
 * 대상: `components/admin/**` 전부 + `app/admin/**\/page.tsx`.
 *  - rawErrorRender: 서버 `json.error`·`json.message`·`e.message` 를 넣은 state 를 JSX 에 `{x}` 로 그대로 그린다
 *    (문구 변환 `adminErrorMessage`·`t()` 를 거치지 않음). → `lib/admin/ui/admin-error-message.ts` 로 바꾼다.
 *  - fetchWithoutOkCheck: `await fetch|adminFetch(` 결과를 받은 뒤 32줄 안에 `.ok`·`status` 확인이 없다
 *    (실패가 빈 목록으로 숨는다).
 * 목표 = 0. 판정해서 결함이 아닌 곳만 `EXEMPT` 에 근거와 함께 둔다(감사 `area6-sound-ui.md` §6 개별 판정).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

const EXEMPT: Readonly<Record<string, string>> = {
  // rawErrorRender — 카탈로그 문구로 바꿔 넣는 곳 (감사 E1 「결함 아님 6」)
  "components/admin/ads-console/new/AdsConsoleNewHub.tsx::rawErrorRender": "서버 코드를 카탈로그 문구로 바꿔 넣음",
  "components/admin/community/posts/CommunityPostPhotoStrip.tsx::rawErrorRender": "서버 코드를 카탈로그 문구로 바꿔 넣음",
  "components/admin/gift/panels/AdminGiftIssuancePanel.tsx::rawErrorRender": "서버 코드를 카탈로그 문구로 바꿔 넣음",
  "components/admin/gift/panels/AdminGiftProductDetailConsole.tsx::rawErrorRender": "서버 코드를 카탈로그 문구로 바꿔 넣음",
  "components/admin/notifications/AdminNotificationCampaignDetailPage.tsx::rawErrorRender": "서버 코드를 카탈로그 문구로 바꿔 넣음",
  "components/admin/platform-popup/AdminPlatformPopupDetailWorkspace.tsx::rawErrorRender": "서버가 언어별 문구를 줌",
  "components/admin/menus/AdminMenusPage.tsx::rawErrorRender":
    "res.error 는 lib `categoryAdminErrorText` 가 만든 문구 (원문 아님 — category-admin-raw-error.test.ts 가 확인)",
  // fetchWithoutOkCheck — 호출부·32줄 뒤에서 확인 (감사 E2 「결함 아님 4」)
  "components/admin/menus/AdminMainBottomNavPage.tsx::fetchWithoutOkCheck": "호출부 :142·:162 가 확인",
  "components/admin/platform-events/AdminPlatformEventDistributionPanel.tsx::fetchWithoutOkCheck": "32줄 뒤에서 확인",
  "components/admin/users/CreateMemberForm.tsx::fetchWithoutOkCheck": "32줄 뒤에서 확인",
};

function walk(dir: string, pick: (rel: string) => boolean, out: string[] = []): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const name of fs.readdirSync(abs)) {
    const rel = `${dir}/${name}`;
    if (fs.statSync(path.join(ROOT, rel)).isDirectory()) {
      if (name !== "__tests__") walk(rel, pick, out);
    } else if (pick(rel)) out.push(rel);
  }
  return out;
}

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

export function rawErrorRenderHits(src: string): string[] {
  const s = strip(src);
  const rawVars = new Set<string>();
  const re =
    /set(\w+)\(\s*(?:String\()?\s*(?:json|data|body|j|res\w*|payload|r|out|result)\??\.(?:error|message)\b(?!\s*[!=]==?)|set(\w+)\(\s*(?:e|err|error)\s+instanceof\s+Error\s*\?\s*(?:e|err|error)\.message|set(\w+)\(\s*["'](?:[a-z]+_)+[a-z]+["']\s*\)/g;
  for (const m of s.matchAll(re)) {
    const lineText = s.slice(s.lastIndexOf("\n", m.index) + 1, s.indexOf("\n", m.index));
    if (/ErrorMessage\(|ErrorText\(|errorKey|messageKey|\bt\(|safeT\(|translate/.test(lineText)) continue;
    const name = m[1] ?? m[2] ?? m[3];
    if (!/error|err$/i.test(name)) continue;
    rawVars.add(name.charAt(0).toLowerCase() + name.slice(1));
  }
  const hits: string[] = [];
  for (const v of rawVars) {
    const direct = new RegExp(`\\{\\s*${v}\\s*\\}`);
    if (!direct.test(s)) continue;
    if (new RegExp(`(?:code|error|message)=\\{\\s*${v}\\s*\\}`).test(s.replace(new RegExp(`\\{\\s*${v}\\s*\\?`, "g"), ""))) continue;
    hits.push(`{${v}}`);
  }
  return hits;
}

export function fetchWithoutOkCheckHits(src: string): string[] {
  const lines = strip(src).split("\n");
  const hits: string[] = [];
  lines.forEach((l, i) => {
    const m = /(?:const|let)\s+(\w+)\s*=\s*await\s+(?:fetch|adminFetch)\(/.exec(l);
    if (!m) return;
    const win = lines.slice(i, i + 32).join("\n");
    if (!/\.ok\b|\bstatus\b|assertOk|readAdminJson|parseAdmin|throwIfNotOk|adminJsonOrThrow/.test(win)) {
      hits.push(`:${i + 1} ${l.trim().slice(0, 80)}`);
    }
  });
  return hits;
}

function scan(): string[] {
  const files = [
    ...walk("components/admin", (r) => /\.tsx?$/.test(r) && !/\.test\.tsx?$/.test(r)),
    ...walk("app/admin", (r) => r.endsWith("/page.tsx")),
  ];
  const out: string[] = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    for (const [rule, fn] of [
      ["rawErrorRender", rawErrorRenderHits],
      ["fetchWithoutOkCheck", fetchWithoutOkCheckHits],
    ] as const) {
      if (EXEMPT[`${f}::${rule}`]) continue;
      for (const h of fn(src)) out.push(`${f} [${rule}] ${h}`);
    }
  }
  return out;
}

describe("어드민 화면 오류 원문 노출 래칫 (재감사 v2 §6-13·§6-14)", () => {
  it("서버 오류 코드·예외 문장을 그대로 그리는 곳 · 실패 확인 없는 fetch = 0", () => {
    expect(scan()).toEqual([]);
  });

  it("규칙이 실제 결함 모양을 잡는다", () => {
    expect(rawErrorRenderHits('setError(json.error ?? "x"); return <p>{error}</p>;')).toEqual(["{error}"]);
    expect(rawErrorRenderHits('setError("network_error"); return <p>{error}</p>;')).toEqual(["{error}"]);
    expect(rawErrorRenderHits("setError(adminErrorMessage({ json }, t)); return <p>{error}</p>;")).toEqual([]);
    expect(fetchWithoutOkCheckHits("const res = await fetch(u);\nconst j = await res.json();\nsetOpts(j.events ?? []);")).toHaveLength(1);
  });

  it("예외 표의 파일은 실제로 있다", () => {
    for (const k of Object.keys(EXEMPT)) expect(fs.existsSync(path.join(ROOT, k.split("::")[0])), k).toBe(true);
  });
});
