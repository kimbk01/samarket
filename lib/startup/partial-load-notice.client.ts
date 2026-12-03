import { translate } from "@/lib/i18n/messages";
import {
  PARTIAL_LOAD_NOTICE_BUTTON_STYLE,
  PARTIAL_LOAD_NOTICE_ID,
  PARTIAL_LOAD_NOTICE_STYLE,
  partialLoadNoticeLang,
} from "@/lib/startup/server-content-guard";

/**
 * 서버 본문이 있는 웹 문서의 조각 실패·멈춤 안내 — 본문을 가리지 않는 위쪽 작은 띠(문서당 1개).
 * 인라인 시작 가드(`pre-hydration-guard-script.ts`)의 띠와 같은 id·모양 — 이미 있으면 다시 만들지 않는다.
 */
export function showPartialLoadNotice(): void {
  if (typeof document === "undefined") return;
  try {
    if (document.getElementById(PARTIAL_LOAD_NOTICE_ID)) return;
    const lang = partialLoadNoticeLang(document.documentElement.lang);
    const bar = document.createElement("div");
    bar.id = PARTIAL_LOAD_NOTICE_ID;
    bar.setAttribute("role", "status");
    bar.style.cssText = PARTIAL_LOAD_NOTICE_STYLE;
    const text = document.createElement("span");
    text.textContent = translate(lang, "seo_partial_load_notice");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = translate(lang, "seo_partial_load_reload");
    btn.style.cssText = PARTIAL_LOAD_NOTICE_BUTTON_STYLE;
    btn.onclick = () => window.location.reload();
    bar.appendChild(text);
    bar.appendChild(btn);
    document.body.appendChild(bar);
  } catch {
    /* 안내 실패는 무시 — 본문은 그대로 */
  }
}
