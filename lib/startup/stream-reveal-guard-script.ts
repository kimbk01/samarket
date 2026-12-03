/**
 * 스트리밍 경계 공개 보장 — 구글 렌더 증거 설계 S1 (`docs/marketing/seo-stream-reveal-design-2026-12-03.md`).
 *
 * 증거: React 19.2 인라인 런타임은 `$RC(B,S)` 로 경계를 공개 대기열 `$RB` 에 넣고, **첫 공개를
 * `requestAnimationFrame($RV.bind(null,$RB))` 로만** 실행한다. 구글 렌더(라운지 실제 URL 테스트·홈 실제 색인본)에서
 * 그 프레임 콜백이 실행되지 않아 본문이 `<div hidden id="S:…">` 에 남았다. 프레임 콜백을 막으면 같은 상태가 재현되고,
 * 문서가 다 들어온 뒤 React 의 `$RV($RB)` 를 직접 부르면 전부 공개된다(운영 재현 2026-12-03).
 *
 * 동작: `DOMContentLoaded` 뒤 0ms 와 100ms 간격 **최대 20회(2초)** — `$RB` 에 대기가 있고 `$RV` 가 함수일 때만 1회 호출.
 * 사람 브라우저는 프레임 콜백이 먼저 돌아 `$RB` 가 비어 있으므로 아무것도 하지 않는다. `$RV` 는 처리 뒤 대기열을 비우므로
 * 나중에 프레임 콜백이 돌아도 빈 대기열이다. React 내부 이름이 바뀌면 조건이 거짓 → 아무것도 하지 않는다.
 * 로봇 UA 분기 없음. 모듈 import 없음 · ES5 (루트 `<head>` 인라인).
 */
export const STREAM_REVEAL_MAX_TICKS = 20;
export const STREAM_REVEAL_TICK_MS = 100;

export function buildStreamRevealGuardScript(): string {
  return `(function(){try{var n=0;function f(){try{var q=window.$RB,v=window.$RV;if(q&&q.length&&typeof v==="function")v(q);}catch(e){}if(++n<${STREAM_REVEAL_MAX_TICKS})setTimeout(f,${STREAM_REVEAL_TICK_MS});}function s(){setTimeout(f,0);}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",s);else s();}catch(e){}})();`;
}
