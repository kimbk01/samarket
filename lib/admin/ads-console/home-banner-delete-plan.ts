/**
 * 홈 배너 삭제·되살리기·영구 삭제 계획 — 순수 함수 (광고 설계 v4 5-1 · 6-3 「삭제 → 삭제됨 목록 → 되살리기 / 영구 삭제」).
 * 저장은 `server/extra-delete.ts` 가 기존 홈 구성 저장(PUT `/api/admin/home-layout` · 읽은 판 번호로만 · 다르면 409)으로 한다.
 *
 * - 삭제: 그 배너에 삭제 표시(`deletedAt`) + 숨김(`visible: false` — 이 칸을 모르는 예전 웹 코드가 떠 있는 앱에서도 안 보이게).
 *   노출 중·예약·일시중지면 먼저 종료(끝 시각 = 지금 · `planHomeBannerControl("end")` 와 같은 규칙) — 「종료하고 삭제」.
 *   삭제 표시 배너는 앱 화면·최대 10개 수에서 빠지고 목록 맨 뒤로 간다(`normalizeHomeLayout`).
 * - 되살리기: 삭제 표시만 지운다(종료는 그대로 — 다른 광고의 되살리기와 같다). 앱에 나오는 배너가 이미 10개면 거절.
 * - 영구 삭제: 삭제 표시된 배너만 홈 구성에서 뺀다(원본은 감사 기록 before 에 남긴다 = 백업).
 */
import {
  HOME_BANNERS_DELETED_MAX,
  HOME_BANNERS_MAX,
  isHomeBannerDeleted,
  type HomeBannerConfig,
  type HomeLayoutConfig,
} from "@/lib/home/home-layout-contract";
import { planHomeBannerControl } from "@/lib/admin/ads-console/operator-banner-plan";
import { adsConsoleDeleteEndsFirst } from "@/lib/admin/ads-console/action-matrix";
import { homeBannerStatus } from "@/lib/admin/ads-console/list-model";

type Fail = { ok: false; error: string };
type Ok = { ok: true; config: HomeLayoutConfig; before: HomeBannerConfig; after: HomeBannerConfig | null; endsFirst: boolean };

function find(config: HomeLayoutConfig, bannerId: string): { idx: number; banner: HomeBannerConfig } | null {
  const idx = config.banners.findIndex((b) => b.id === bannerId);
  return idx < 0 ? null : { idx, banner: config.banners[idx]! };
}

/** 삭제 미리보기·실행 공용 — 노출 중·예약·일시중지면 「종료하고 삭제」 */
export function homeBannerDeleteEndsFirst(b: HomeBannerConfig, nowMs: number): boolean {
  return adsConsoleDeleteEndsFirst(homeBannerStatus(b, nowMs));
}

export function planHomeBannerSoftDelete(config: HomeLayoutConfig, bannerId: string, nowIso: string): Ok | Fail {
  const hit = find(config, bannerId);
  if (!hit) return { ok: false, error: "not_found" };
  if (isHomeBannerDeleted(hit.banner)) return { ok: false, error: "already_deleted" };
  // 삭제됨이 이미 가득(20)이면 저장 검사(too_many_banners)에서 막히기 전에 이유를 알린다 (최종 재감사 3)
  if (config.banners.filter((b) => isHomeBannerDeleted(b)).length >= HOME_BANNERS_DELETED_MAX) {
    return { ok: false, error: "deleted_limit" };
  }
  const nowMs = Date.parse(nowIso);
  const endsFirst = homeBannerDeleteEndsFirst(hit.banner, nowMs);
  let base = config;
  if (endsFirst) {
    const ended = planHomeBannerControl(config, bannerId, "end", nowIso);
    if (!ended.ok) return ended;
    base = ended.config;
  }
  const cur = base.banners[hit.idx]!;
  const after: HomeBannerConfig = { ...cur, visible: false, deletedAt: nowIso };
  const banners = base.banners.map((b, i) => (i === hit.idx ? after : b));
  return { ok: true, config: { ...base, banners }, before: hit.banner, after, endsFirst };
}

export function planHomeBannerRestore(config: HomeLayoutConfig, bannerId: string): Ok | Fail {
  const hit = find(config, bannerId);
  if (!hit) return { ok: false, error: "not_found" };
  if (!isHomeBannerDeleted(hit.banner)) return { ok: false, error: "not_deleted" };
  const live = config.banners.filter((b) => !isHomeBannerDeleted(b)).length;
  if (live >= HOME_BANNERS_MAX) return { ok: false, error: "restore_limit" };
  const after: HomeBannerConfig = { ...hit.banner };
  delete after.deletedAt;
  const banners = config.banners.map((b, i) => (i === hit.idx ? after : b));
  return { ok: true, config: { ...config, banners }, before: hit.banner, after, endsFirst: false };
}

export function planHomeBannerPurge(config: HomeLayoutConfig, bannerId: string): Ok | Fail {
  const hit = find(config, bannerId);
  if (!hit) return { ok: false, error: "not_found" };
  if (!isHomeBannerDeleted(hit.banner)) return { ok: false, error: "not_deleted" };
  return {
    ok: true,
    config: { ...config, banners: config.banners.filter((_, i) => i !== hit.idx) },
    before: hit.banner,
    after: null,
    endsFirst: false,
  };
}
