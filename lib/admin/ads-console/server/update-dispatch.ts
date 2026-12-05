/**
 * 광고 폼 저장 판정·분배 (설계 plan-v4 §5-1 · §6-3 · §6-5) — 순수 (쓰기 함수는 주입 · 시험에서 가짜로 바꾼다).
 *
 * 1) 등록: 운영 등록 종류만 · 초안 없는 종류에 초안 저장 거절.
 * 2) 수정: 읽은 판(revision)과 지금 판이 다르면 409 — 다시 읽게 하고 덮어쓰지 않는다.
 *    고칠 수 없는 칸(회원·매장 돈 낸 광고 표 밖)이 바뀌었으면 거절.
 * 3) 종류마다 기존 만들기·수정 경로를 부르는 쓰기 함수 하나로 보낸다.
 */
import type { AdsConsoleAdvertiserClass, AdsConsoleKind } from "@/lib/admin/ads-console/types";
import {
  adsFormEditableFields,
  adsFormFieldsFor,
  adsFormProblems,
  adsFormSupportsDraft,
  adsFormSupportsSchedule,
  isAdsFormCreateKind,
  type AdsFormField,
  type AdsFormIntent,
  type AdsFormKind,
  type AdsFormProblem,
  type AdsFormSpotPreset,
  type AdsFormValues,
} from "@/lib/admin/ads-console/new-kinds";

/** 수정할 광고의 지금 값 (서버가 기존 읽기 경로로 읽은 것) */
export type AdsFormSource = {
  consoleKind: AdsConsoleKind;
  id: string;
  formKind: AdsFormKind;
  advertiserClass: AdsConsoleAdvertiserClass;
  preset: AdsFormSpotPreset | null;
  values: AdsFormValues;
  /** 판 번호 — 기존 판(updated_at·홈 구성 revision)이 있으면 그것 + 값 지문 */
  revision: string;
  /** 쓰기 함수가 쓰는 원천 값 (피드 도메인 · 판 updated_at · 신청 id 등) */
  native: Record<string, unknown>;
};

export type AdsFormCreateInput = {
  mode: "create";
  formKind: AdsFormKind;
  preset: AdsFormSpotPreset;
  values: AdsFormValues;
  intent: AdsFormIntent;
  reason: string;
  lang: "ko" | "en";
  nowIso: string;
};

export type AdsFormEditInput = {
  mode: "edit";
  source: AdsFormSource;
  expectedRevision: string;
  values: AdsFormValues;
  changed: AdsFormField[];
  reason: string;
  lang: "ko" | "en";
  nowIso: string;
};

export type AdsFormSaveResult =
  | { ok: true; kind: AdsConsoleKind; id: string; notes?: string[] }
  /** partialId = 만들기 중간에 멈춰 초안만 남은 광고 (화면이 그 상세로 보냄) */
  | { ok: false; error: string; status: number; problems?: AdsFormProblem[]; partialId?: string };

export type AdsFormWriter = {
  create?: (input: AdsFormCreateInput) => Promise<AdsFormSaveResult>;
  edit?: (input: AdsFormEditInput) => Promise<AdsFormSaveResult>;
};

export type AdsFormWriters = Partial<Record<AdsFormKind, AdsFormWriter>>;

const fail = (error: string, status: number, problems?: AdsFormProblem[]): AdsFormSaveResult => ({
  ok: false,
  error,
  status,
  ...(problems?.length ? { problems } : {}),
});

/** 등록 */
export async function dispatchAdsFormCreate(input: AdsFormCreateInput, writers: AdsFormWriters): Promise<AdsFormSaveResult> {
  if (!isAdsFormCreateKind(input.formKind)) return fail("kind_not_creatable", 400);
  if (input.preset.formKind !== input.formKind) return fail("spot_kind_mismatch", 400);
  if (input.intent === "draft" && !adsFormSupportsDraft(input.formKind)) return fail("draft_not_supported", 400);
  // 기간 칸이 없는 종류(이벤트 배너 = 이벤트 기간을 따름)에 예약 저장 거절 — 예약 시각을 쓸 곳이 없다
  if (input.intent === "schedule" && !adsFormSupportsSchedule(input.formKind)) return fail("schedule_not_supported", 400);
  // 화면 안내와 같은 필수 칸 검사 (실제 규칙은 아래 기존 경로가 다시 검사)
  const problems = adsFormProblems(input.formKind, input.values, input.intent, adsFormFieldsFor(input.formKind, input.preset), input.preset);
  if (problems.length) return fail("invalid_input", 400, problems);
  const w = writers[input.formKind]?.create;
  if (!w) return fail("kind_not_creatable", 400);
  return w(input);
}

/** 수정 */
export async function dispatchAdsFormEdit(input: AdsFormEditInput, writers: AdsFormWriters): Promise<AdsFormSaveResult> {
  const src = input.source;
  // 읽은 판과 다르면 저장하지 않는다 (다른 사람이 먼저 저장 · 409 → 화면이 다시 읽음)
  if (!input.expectedRevision || input.expectedRevision !== src.revision) return fail("stale_revision", 409);
  const editable = adsFormEditableFields(src.formKind, src.advertiserClass, src.preset);
  const changed = [...new Set(input.changed)];
  if (changed.length === 0) return fail("no_changes", 400);
  const locked = changed.filter((f) => !editable.includes(f));
  if (locked.length) return fail("field_not_editable", 400);
  // 형 표시: filter 가 「end_required 없음」으로 좁히지 않게 (아래에서 다시 넣는다)
  const problems: AdsFormProblem[] = adsFormProblems(src.formKind, input.values, "draft", changed, src.preset).filter(
    // 기간 비움 검사는 수정에서도 — 이미 노출 중인 광고의 종료를 지우지 못하게
    (p) => p !== "end_required"
  );
  if (changed.includes("period") && src.values.endAt && !input.values.endAt) problems.push("end_required");
  if (problems.length) return fail("invalid_input", 400, problems);
  const w = writers[src.formKind]?.edit;
  if (!w) return fail("kind_not_editable", 400);
  return w({ ...input, changed });
}

/** 값 지문 — 같은 값이면 같은 글 (판 번호가 없는 표의 동시 저장 확인) */
export function adsFormFingerprint(native: string | null | undefined, values: AdsFormValues): string {
  const s = JSON.stringify(values);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${native ?? ""}#${h.toString(16)}`;
}
