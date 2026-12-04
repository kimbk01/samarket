/**
 * 재감사 v2 §6-11·§6-12 — 화면 표준 래칫 빈틈 규칙의 판정 시험 (전수 래칫 `admin-ui-standard-full-ratchet.test.ts` 가 같은 규칙을 쓴다).
 */
import { describe, expect, it } from "vitest";
import { ADMIN_UI_UNIFY_RULES } from "@/lib/admin/ui-standard/admin-ui-standard-rules";

const R = ADMIN_UI_UNIFY_RULES;
const F = "components/admin/x/X.tsx";

describe("S3 inlineSaveButton — 시트 안 저장 버튼 직접 쓰기 금지", () => {
  it("저장 바 없이 AdminFormSheet 를 쓰면 위반", () => {
    expect(R.inlineSaveButton(`<AdminFormSheet title="a" onClose={c}>…</AdminFormSheet>`, F)).toHaveLength(1);
  });
  it("시트·대화상자 파일에서 저장 CTA 를 직접 그리면 CTA 마다 위반", () => {
    expect(R.inlineSaveButton(`<AdminActionButton>{adminCta("save", ko)}</AdminActionButton>`, "components/admin/x/XModal.tsx")).toHaveLength(1);
  });
  it("AdminFormSheetSaveBar 를 쓰면 통과", () => {
    expect(R.inlineSaveButton(`<AdminFormSheet footer={<AdminFormSheetSaveBar onCancel={c} onSave={s} />}>`, F)).toEqual([]);
  });
});

describe("S6 clickTimeGuard — 누를 때 막기 금지", () => {
  it("guard() 호출은 위반", () => {
    expect(R.clickTimeGuard(`onClick={() => { if (!writeGuard.guard()) return; save(); }}`, F)).toHaveLength(1);
  });
  it("guard 함수를 속성으로 넘겨 누를 때 막는 것도 위반", () => {
    expect(R.clickTimeGuard(`<Panel guardWrite={writeGuard.guard} />`, F)).toHaveLength(1);
  });
  it("막힘 버튼 부품·판정 훅 자체는 제외", () => {
    expect(R.clickTimeGuard(`if (!writeGuard.guard()) return;`, "components/admin/ui/AdminGuardedButton.tsx")).toEqual([]);
  });
});

describe("S2 rawTable — 표준 틀 없는 표", () => {
  it("표준 틀 없이 <table> 은 위반", () => {
    expect(R.rawTable(`<table className="w-full">`, F)).toHaveLength(1);
  });
  it("AdminManagementTableViewport 안의 표는 통과", () => {
    expect(R.rawTable(`<AdminManagementTableViewport><table>`, F)).toEqual([]);
  });
  it("표가 여러 개면 표마다 틀로 감싼다 — 틀 1개에 표 2개는 1 위반", () => {
    expect(R.rawTable(`<AdminManagementTableViewport><table></table></AdminManagementTableViewport><div className="overflow-x-auto"><table>`, F)).toHaveLength(1);
  });
});

describe("S5 localErrorState — error·err 이름 (변경 요청 + 토스트 없음)", () => {
  const save = `const r = await fetch(u, { method: "POST" });`;
  it("변경 요청을 보내면서 error state 로 결과를 보이면 위반", () => {
    expect(R.localErrorState(`const [error, setError] = useState<string | null>(null); ${save}`, F)).toEqual(["error"]);
  });
  it("토스트를 쓰면 error state 는 읽기 오류로 보고 통과", () => {
    expect(R.localErrorState(`const toast = useAdminToast(); const [error, setError] = useState(null); ${save}`, F)).toEqual([]);
  });
  it("토스트를 써도 error state 를 글자로 직접 그리면 위반 — 실패 안내는 토스트, 화면 자리 오류는 AdminErrorState", () => {
    expect(
      R.localErrorState(`const toast = useAdminToast(); const [error, setError] = useState(null); ${save}\n<p className="text-sam-danger">{error}</p>`, F)
    ).toEqual(["error"]);
    expect(
      R.localErrorState(`const toast = useAdminToast(); const [err, setErr] = useState(null); ${save}\n{err ? <p>{err}</p> : null}`, F)
    ).toEqual(["err"]);
  });
  it("목록을 처음 읽다 실패한 상태를 AdminErrorState 로 화면 자리에 남기면 통과", () => {
    expect(
      R.localErrorState(`const toast = useAdminToast(); const [error, setError] = useState(null); ${save}\n{error ? <AdminErrorState ko={ko} code={error} onRetry={load} /> : null}`, F)
    ).toEqual([]);
  });
  it("읽기만 하는 화면의 error state 는 통과", () => {
    expect(R.localErrorState(`const [error, setError] = useState(null); await fetch(u);`, F)).toEqual([]);
  });
});

describe("S8 nonstandardRadius — 임의 값·3xl·썸네일 기본 12px", () => {
  it("rounded-[12px]·rounded-3xl 은 위반, 4px 은 통과", () => {
    expect(R.nonstandardRadius(`rounded-[12px] rounded-3xl rounded-[4px] rounded-ui-rect`, F)).toEqual(["rounded-3xl", "rounded-[12px]"]);
  });
  it("떠 있는 오버레이 반경 토큰은 통과", () => {
    expect(R.nonstandardRadius(`rounded-[length:var(--overlay-radius-md)]`, F)).toEqual([]);
  });
  it("SamarketThumbnail 을 둥글기 지정 없이 쓰면 위반", () => {
    expect(R.nonstandardRadius(`<SamarketThumbnail src={a} size={40} />`, F)).toHaveLength(1);
    expect(R.nonstandardRadius(`<SamarketThumbnail src={a} roundedClassName="rounded-ui-rect" />`, F)).toEqual([]);
  });
});

describe("S7 inlineEn·langTernary", () => {
  it("영어 문장 JSX·속성은 위반, 약어는 통과", () => {
    expect(R.inlineEn(`<nav aria-label="Breadcrumb"><th>avg ms</th><span>URL</span>`, F)).toHaveLength(2);
    expect(R.inlineEn(`placeholder="URL"`, F)).toEqual([]);
  });
  it("언어 삼항은 위반, 날짜 로캘 단일 정의 파일은 제외", () => {
    expect(R.langTernary(`const x = language === "en" ? a.labelEn : a.labelKo;`, F)).toHaveLength(1);
    expect(R.langTernary(`return language === "en" ? "en-US" : "ko-KR";`, "components/admin/i18n/admin-date-locale.ts")).toEqual([]);
  });
});
