#!/usr/bin/env node
/**
 * 배포 계약 검사 — 정본 `docs/deploy-contract-ssot.md` (Owner 2026-12-03).
 *
 * main 병합 1회 = 운영 배포 1회. 횟수 상한은 없다 — 계약을 지킨 PR 만 병합된다.
 * 실행: CI `deploy-contract` job(PR 마다, ci-ok 에 포함 → 모든 도구·사람의 병합에 적용) · 로컬 병합 훅.
 * CI 는 이 파일을 **main(기준) 판** 으로 실행한다 → PR 안에서 이 검사를 약하게 고쳐도 그 PR 에는 적용되지 않는다.
 *
 * 사용: node scripts/ci/check-deploy-contract.mjs --pr <번호> [--repo owner/name]
 *   (gh CLI 로 PR 본문·파일·같은 작업의 이전 병합을 읽는다. CI 는 GH_TOKEN 사용)
 */
import { execFileSync } from "node:child_process";

/* ── 경로 분류 ───────────────────────────────────────────── */
/** 설계·감사 보고서·시안 — 저장소 금지 (§2-1) */
export const isDesignArtifact = (p) => /^docs\/audit\//.test(p) || /\.html$/.test(p);
/** 화면·서버에 반영되지 않는 파일 (§2-2) */
export const isNonRuntime = (p) =>
  /^(docs|\.cursor|\.claude|\.github|android|ios|windows|capacitor-www|scripts)\//.test(p) ||
  /^[^/]+\.md$/.test(p) ||
  /(^|\/)__tests__\//.test(p) ||
  /\.test\.(ts|tsx|mjs|js)$/.test(p);
/** 통화에 닿는 경로 — AGENTS.md 통화 변경 규정 1번 (§2-5) */
export const isCallPath = (p) =>
  /^lib\/community-messenger\/call/.test(p) ||
  /\/call-v4\//.test(p) ||
  /^lib\/push\/.*([Vv]o[Ii][Pp]|[Cc]all)/.test(p) ||
  /^(components|app)\/.*\/(call[-_.A-Z/]|[A-Za-z]*Call[A-Z.])/.test(p) ||
  /^(android|ios)\/.*(Call|VoIP|Voip|PushKit)/.test(p);
export const isDbPath = (p) => /^supabase\//.test(p);
export const isNativePath = (p) => /^(android|ios)\//.test(p) || /^capacitor\.config\.ts$/.test(p);
/** 계약 자체(규정·검사·CI) */
export const isContractPath = (p) =>
  p === "scripts/ci/check-deploy-contract.mjs" ||
  p === "docs/deploy-contract-ssot.md" ||
  p === "AGENTS.md" ||
  /^\.github\/workflows\//.test(p);

/* ── 본문 계약 블록 ──────────────────────────────────────── */
const FIELDS = ["작업", "지시", "단계", "배포 구분", "로컬 검증", "재감사", "운영 DB", "통화 승인", "규정 변경", "코드 없음", "후속"];

/** `<!-- deploy-contract -->` 아래 `- 필드: 값` 줄을 읽는다. */
export function parseContract(body) {
  const text = String(body ?? "");
  const at = text.indexOf("<!-- deploy-contract -->");
  if (at < 0) return null;
  const out = {};
  for (const line of text.slice(at).split("\n").slice(1)) {
    if (/^<!--\s*\/deploy-contract\s*-->/.test(line.trim())) break;
    const m = line.match(/^\s*[-*]?\s*([^:：]+?)\s*[:：]\s*(.*)$/);
    if (m && FIELDS.includes(m[1].trim())) out[m[1].trim()] = m[2].trim();
  }
  return out;
}

const QUOTE_RE = /[「"“].{2,}[」"”]/;
const DATE_RE = /20\d\d-\d\d-\d\d/;
const filled = (v) => typeof v === "string" && v.length > 0 && !/^<.*>$/.test(v);
const ownerQuote = (v) => filled(v) && QUOTE_RE.test(v) && DATE_RE.test(v);

/**
 * @param {{ body: string, files: string[], priorSameTask: number[] }} input
 * @returns {{ ok: boolean, errors: string[], contract: Record<string,string>|null }}
 */
export function checkContract({ body, files, priorSameTask = [] }) {
  const errors = [];
  const c = parseContract(body);
  if (!c) {
    return {
      ok: false,
      contract: null,
      errors: ["§1 PR 본문에 `<!-- deploy-contract -->` 계약 블록이 없다 — `.github/pull_request_template.md` 양식을 채운다."],
    };
  }

  // §1 필수 칸
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c["작업"] ?? "")) errors.push("§1 작업: 영문 소문자·숫자·- 로 된 작업 이름이 필요하다 (같은 작업은 끝까지 같은 이름).");
  if (!ownerQuote(c["지시"])) errors.push("§1 지시: Owner 지시 원문 인용 「…」과 날짜(YYYY-MM-DD)가 필요하다.");
  if (c["단계"] !== "완료") errors.push("§2-3 단계: `완료` 일 때만 병합한다. 중간 단계는 같은 PR 에 커밋을 쌓고 마지막에 1회 병합.");
  if (!/typecheck/.test(c["로컬 검증"] ?? "") || !/vitest|test:ci/.test(c["로컬 검증"] ?? "") || !/PASS/.test(c["로컬 검증"] ?? ""))
    errors.push("§1 로컬 검증: 최종 HEAD 에서 돌린 typecheck·vitest 결과(PASS)를 적는다.");
  if (!/^(병합 전 완료|해당 없음)/.test(c["재감사"] ?? "")) errors.push("§2-4 재감사: `병합 전 완료` 또는 `해당 없음`. 병합 뒤 재감사 금지.");

  // §2-1 설계·감사·시안 금지
  const design = files.filter(isDesignArtifact);
  if (design.length) errors.push(`§2-1 설계·감사 보고서·시안은 저장소에 올리지 않는다: ${design.slice(0, 5).join(", ")}${design.length > 5 ? " …" : ""} — \`git rm --cached\` 로 뺀다.`);

  // §2-2 코드 없는 단독 배포 금지
  const runtime = files.filter((f) => !isNonRuntime(f));
  if (files.length > 0 && runtime.length === 0 && !ownerQuote(c["코드 없음"]))
    errors.push("§2-2 화면·서버 코드가 없는 PR — 같은 작업의 코드 PR 에 넣는다. Owner 가 따로 요청했으면 `코드 없음: Owner 요청 「원문」 YYYY-MM-DD`.");

  // §2-5 통화
  const call = files.filter(isCallPath);
  if (call.length && !ownerQuote(c["통화 승인"]))
    errors.push(`§2-5 통화 경로 변경(${call.slice(0, 3).join(", ")}${call.length > 3 ? " …" : ""}) — 통화 변경 규정 3번 Owner 승인 원문·날짜를 \`통화 승인:\` 에 적는다.`);

  // §2-6 DB
  const db = files.filter(isDbPath);
  if (db.length && !/적용 완료/.test(c["운영 DB"] ?? ""))
    errors.push("§2-6 supabase/ 변경 — Owner 승인 뒤 운영 DB 에 먼저 적용하고 `운영 DB: 적용 완료 <시각 PHT>` 를 적는다(앱 코드가 새 DB 를 기대하면 DB 가 먼저).");

  // §1 배포 구분 ↔ 실제 파일
  const kind = c["배포 구분"] ?? "";
  if (!/(웹|DB|네이티브)/.test(kind)) errors.push("§1 배포 구분: 웹·DB·네이티브 중 해당하는 것을 적는다.");
  if (db.length && !/DB/.test(kind)) errors.push("§1 배포 구분에 DB 가 빠졌다(supabase/ 변경 있음).");
  if (files.some(isNativePath) && !/네이티브/.test(kind)) errors.push("§1 배포 구분에 네이티브가 빠졌다(android/·ios/ 변경 있음).");

  // §2-7 계약 자체 변경
  const contract = files.filter(isContractPath);
  if (contract.length && !ownerQuote(c["규정 변경"]))
    errors.push(`§2-7 규정·검사·CI 변경(${contract.join(", ")}) — Owner 지시 원문·날짜를 \`규정 변경:\` 에 적는다.`);

  // §2-4 같은 작업 재배포
  if (priorSameTask.length && !/#\d+/.test(c["후속"] ?? ""))
    errors.push(`§2-4 같은 작업(${c["작업"]})이 이미 병합됨(#${priorSameTask.join(", #")}). 병합 뒤 같은 작업 PR 은 결함 후속만 — \`후속: #이전PR 원인 …\` 을 적고 완료 보고 맨 앞에 쓴다.`);

  return { ok: errors.length === 0, errors, contract: c };
}

/* ── gh 로 읽기 ─────────────────────────────────────────── */
function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000 }).trim();
}

export function loadPr(pr, repo) {
  const v = JSON.parse(gh(["pr", "view", String(pr), "-R", repo, "--json", "body,number"]));
  const files = gh(["pr", "diff", String(pr), "-R", repo, "--name-only"]).split("\n").filter(Boolean);
  const task = parseContract(v.body)?.["작업"];
  let priorSameTask = [];
  if (task && /^[a-z0-9-]+$/.test(task)) {
    const hits = JSON.parse(
      gh(["pr", "list", "-R", repo, "--state", "merged", "--search", `"작업: ${task}" in:body`, "--json", "number,body", "--limit", "30"]),
    );
    priorSameTask = hits.filter((h) => h.number !== Number(pr) && parseContract(h.body)?.["작업"] === task).map((h) => h.number);
  }
  return { body: v.body, files, priorSameTask };
}

function main() {
  const args = process.argv.slice(2);
  const pr = args[args.indexOf("--pr") + 1];
  const repo = args.includes("--repo") ? args[args.indexOf("--repo") + 1] : process.env.GITHUB_REPOSITORY || "kimbk01/samarket";
  if (!args.includes("--pr") || !/^\d+$/.test(pr ?? "")) {
    console.error("usage: check-deploy-contract.mjs --pr <number> [--repo owner/name]");
    process.exit(2);
  }
  const r = checkContract(loadPr(pr, repo));
  if (r.ok) {
    console.log(`[deploy-contract] PASS #${pr} 작업=${r.contract["작업"]}`);
    process.exit(0);
  }
  console.error(`[deploy-contract] FAIL #${pr} — 정본 docs/deploy-contract-ssot.md`);
  for (const e of r.errors) console.error(`  - ${e}`);
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
