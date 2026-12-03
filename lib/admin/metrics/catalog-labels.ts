/**
 * 지표·탭 표의 이름은 문구 키로만 둔다 (어드민 감사 7단계 2부 · §4 S7 — 코드 안 한국어 금지).
 * 읽는 쪽(대시보드 응답·화면·시험)이 쓰는 `labelKo`·`labelEn`·`shortKo`·`shortEn` 모양은 그대로 두고,
 * 값은 읽는 순간 카탈로그에서 꺼낸다 — 브라우저에서 어드민 문구 묶음이 등록되기 전에 표가 먼저 읽혀도 빈 글자로 굳지 않게.
 *
 * 클라이언트 안전 — 서버 전용 모듈 import 금지.
 */
import { translate, type MessageKey } from "@/lib/i18n/messages";

type LabelField = "labelKo" | "labelEn" | "shortKo" | "shortEn";

/** `{이름}` 자리 값 — 언어마다 다른 값은 `{ ko, en }` 짝으로 준다. */
export type CatalogLabelVars = Readonly<Record<string, string | number | { readonly ko: string; readonly en: string }>>;

function resolveVars(vars: CatalogLabelVars | undefined, lang: "ko" | "en"): Record<string, string | number> | undefined {
  if (!vars) return undefined;
  return Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, typeof v === "object" ? v[lang] : v]));
}

/** 표 한 줄 입력 — 이름 칸 대신 키(`labelKey`·`shortKey`)를 준다. 브랜드 이름처럼 한국어가 아닌 값은 이름 칸에 그대로 둘 수 있다. */
export type CatalogLabeledInput<T> = Omit<T, LabelField> &
  Partial<Pick<T, Extract<keyof T, LabelField>>> & {
    labelKey?: MessageKey;
    shortKey?: MessageKey;
    /** 키 문구의 `{이름}` 자리 값 (예: 브랜드) */
    labelVars?: CatalogLabelVars;
  };

/** 키 → `labelKo`·`labelEn`(·`shortKo`·`shortEn`) 읽기 칸을 붙여 표 한 줄을 돌려준다. */
export function withCatalogLabels<T>(row: CatalogLabeledInput<T>): T {
  const { labelKey, shortKey, labelVars } = row;
  const ko = () => resolveVars(labelVars, "ko");
  const en = () => resolveVars(labelVars, "en");
  const props: PropertyDescriptorMap = {};
  if (labelKey) {
    props.labelKo = { enumerable: true, configurable: true, get: () => translate("ko", labelKey, ko()) };
    props.labelEn = { enumerable: true, configurable: true, get: () => translate("en", labelKey, en()) };
  }
  if (shortKey) {
    props.shortKo = { enumerable: true, configurable: true, get: () => translate("ko", shortKey, ko()) };
    props.shortEn = { enumerable: true, configurable: true, get: () => translate("en", shortKey, en()) };
  }
  return Object.defineProperties(row, props) as unknown as T;
}
