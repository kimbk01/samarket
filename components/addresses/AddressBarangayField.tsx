"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { Sam } from "@/lib/ui/sam-component-classes";
import { tapHaptic } from "@/lib/ui/tap-haptic";
import type { CanonicalAddressDraft } from "@/lib/addresses/canonical-address-draft";
import type { BarangayOption, BarangayOptionsResponse } from "@/lib/addresses/barangay-options-types";

/** 저장 화면이 들고 있는 바랑가이 값 — code 가 있을 때만 서버로 보낸다(서버가 그 시 목록에서 다시 확인) */
export type AddressBarangayValue = {
  code: string | null;
  name: string | null;
  /** Manila 공식 구역 코드 */
  sub: string | null;
  /** 구글 후보가 목록에서 1곳으로 맞아 자동으로 정해졌는지(글자로만 보임) */
  auto: boolean;
};

export const EMPTY_BARANGAY_VALUE: AddressBarangayValue = { code: null, name: null, sub: null, auto: false };

export type AddressBarangayLoadState = "idle" | "loading" | "ready" | "failed";

function normalizeQuery(v: string): string {
  return v
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * 주소 저장 화면의 바랑가이 줄 + 선택 시트 — 주소 단일 정의 1단계 (설계 §4-1·§6, 시안 ①②③③-2)
 * - 필리핀만. 한국 주소는 줄이 없다.
 * - 구글 sublocality_level_2 후보가 그 시 목록에서 정확히 1곳이면 글자로만 보인다(자동 확정).
 * - 아니면 「바랑가이 선택」 → 그 시 목록(검색). Manila 는 공식 구역(자동) → 번호 바랑가이.
 * - 위치가 그대로인 수정(후보 없음)은 저장된 바랑가이 코드를 그대로 보인다.
 */
export function AddressBarangayField(props: {
  draft: CanonicalAddressDraft;
  value: AddressBarangayValue;
  onChange: (next: AddressBarangayValue) => void;
  /** 저장된 값(수정) — 위치가 바뀌지 않았을 때 보임 */
  savedValue: AddressBarangayValue | null;
  required: boolean;
  invalid: boolean;
  onLoadState?: (state: AddressBarangayLoadState, hasList: boolean) => void;
}) {
  const { t } = useI18n();
  const { draft, value, onChange, savedValue, required, invalid, onLoadState } = props;
  const [state, setState] = useState<AddressBarangayLoadState>("idle");
  const [options, setOptions] = useState<BarangayOptionsResponse | null>(null);
  const [open, setOpen] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onLoadStateRef = useRef(onLoadState);
  onLoadStateRef.current = onLoadState;
  const savedRef = useRef(savedValue);
  savedRef.current = savedValue;

  const isPh = (draft.countryCode ?? "PH") !== "KR";
  const requestKey = JSON.stringify([
    draft.countryCode ?? "PH",
    draft.cityMunicipality ?? "",
    draft.province ?? "",
    draft.formattedAddress ?? "",
    draft.streetAddress ?? "",
    draft.barangayCandidates ?? null,
    draft.areaCandidates ?? null,
  ]);

  /** 위치가 바뀌면(첫 진입 제외) 예전 바랑가이를 먼저 지운다 — 새 목록을 받기 전·실패 때 옛 코드가 저장되지 않게 */
  const prevKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevKeyRef.current !== null && prevKeyRef.current !== requestKey) {
      onChangeRef.current(EMPTY_BARANGAY_VALUE);
    }
    prevKeyRef.current = requestKey;
    if (!isPh) {
      setState("idle");
      setOptions(null);
      onLoadStateRef.current?.("idle", false);
      return;
    }
    const ctrl = new AbortController();
    setState("loading");
    onLoadStateRef.current?.("loading", false);
    void (async () => {
      try {
        const res = await fetch("/api/me/addresses/barangay-options", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
          body: JSON.stringify({
            countryCode: "PH",
            cityMunicipality: draft.cityMunicipality,
            province: draft.province,
            formattedAddress: draft.formattedAddress,
            streetAddress: draft.streetAddress,
            barangayCandidates: draft.barangayCandidates ?? [],
            areaCandidates: draft.areaCandidates ?? [],
          }),
        });
        const j = (await res.json().catch(() => null)) as BarangayOptionsResponse | null;
        if (ctrl.signal.aborted) return;
        if (!res.ok || !j?.ok) {
          setState("failed");
          onLoadStateRef.current?.("failed", false);
          return;
        }
        setOptions(j);
        setState("ready");
        onLoadStateRef.current?.("ready", j.barangays.length > 0);
        const hasCandidates = draft.barangayCandidates !== undefined;
        if (j.matched) {
          const sub = j.barangays.find((b) => b.code === j.matched?.code)?.sub ?? null;
          onChangeRef.current({ code: j.matched.code, name: j.matched.name, sub, auto: true });
        } else if (!hasCandidates && savedRef.current?.code) {
          /** 위치가 그대로인 수정 — 저장된 바랑가이 */
          onChangeRef.current(savedRef.current);
        } else {
          onChangeRef.current({ ...EMPTY_BARANGAY_VALUE, sub: j.submunicipalityCode });
        }
      } catch {
        if (ctrl.signal.aborted) return;
        setState("failed");
        onLoadStateRef.current?.("failed", false);
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 요청 칸이 바뀔 때만
  }, [requestKey, isPh, retryTick]);

  if (!isPh) return null;
  if (state === "ready" && options && options.barangays.length === 0) return null;

  const labelClass = "mb-2 block sam-text-body-secondary font-bold text-sam-fg";
  const chosen = Boolean(value.code);

  return (
    <div data-testid="address-barangay-field">
      <span className={labelClass}>
        {t("addr_brgy_label")}{" "}
        {value.auto ? null : (
          <span className={`sam-text-helper font-bold ${required ? "text-sam-danger" : "font-medium text-sam-muted"}`}>
            {required ? t("addr_v3_required") : `(${t("addr_v3_optional")})`}
          </span>
        )}
      </span>
      {value.auto && value.name ? (
        <p className="rounded-ui-rect border border-sam-border-soft bg-sam-surface px-4 py-3 sam-text-body text-sam-fg" data-testid="address-barangay-auto">
          {value.name}
          <span className="mt-0.5 block sam-text-helper text-sam-muted">{t("addr_brgy_auto_hint")}</span>
        </p>
      ) : (
        <button
          type="button"
          disabled={state !== "ready" && state !== "failed"}
          onClick={() => {
            if (state === "failed") {
              setRetryTick((n) => n + 1);
              return;
            }
            tapHaptic("select");
            setOpen(true);
          }}
          aria-describedby={invalid ? "addr-barangay-err" : undefined}
          className={`sam-press flex h-[52px] w-full items-center justify-between gap-2 rounded-ui-rect border bg-sam-surface px-4 text-left sam-text-body ${Sam.focusRing} ${
            invalid ? "border-sam-danger" : "border-sam-border"
          }`}
          data-testid="address-barangay-open"
        >
          <span className={chosen ? "text-sam-fg" : "text-sam-muted"}>
            {state === "loading"
              ? t("addr_brgy_loading")
              : state === "failed"
                ? t("addr_brgy_load_failed")
                : chosen
                  ? value.name
                  : t("addr_brgy_pick")}
          </span>
          <svg className="h-4 w-4 shrink-0 text-sam-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      )}
      {invalid ? (
        <span id="addr-barangay-err" role="alert" className="mt-1.5 block sam-text-helper font-medium text-sam-danger">
          {t("addr_brgy_required_err")}
        </span>
      ) : null}
      {open && options ? (
        <BarangayPickerSheet
          options={options}
          initialSub={value.sub ?? options.submunicipalityCode}
          cityLabel={draft.cityMunicipality ?? ""}
          onClose={() => setOpen(false)}
          onPick={(b) => {
            tapHaptic("select");
            onChange({ code: b.code, name: b.name, sub: b.sub, auto: false });
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function BarangayPickerSheet(props: {
  options: BarangayOptionsResponse;
  initialSub: string | null;
  cityLabel: string;
  onClose: () => void;
  onPick: (b: BarangayOption) => void;
}) {
  const { t } = useI18n();
  const { options, initialSub, cityLabel, onClose, onPick } = props;
  const isManila = options.submunicipalities.length > 0;
  const [sub, setSub] = useState<string | null>(isManila ? initialSub : null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const subName = isManila ? options.submunicipalities.find((s) => s.code === sub)?.name ?? null : null;
  const showSubList = isManila && !sub && !query.trim();

  const rows = useMemo(() => {
    const q = normalizeQuery(query);
    let list = options.barangays;
    if (isManila && sub && !q) list = list.filter((b) => b.sub === sub);
    if (q) list = list.filter((b) => normalizeQuery(b.name).includes(q));
    const top = new Set(options.ambiguousCodes);
    if (top.size === 0) return list;
    return [...list.filter((b) => top.has(b.code)), ...list.filter((b) => !top.has(b.code))];
  }, [isManila, options.ambiguousCodes, options.barangays, query, sub]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={t("addr_brgy_pick")}>
      <button type="button" aria-label={t("common_close")} className={`${Sam.sheet.backdrop} fixed inset-0`} onClick={onClose} />
      <div className={`${Sam.sheet.panel} relative flex max-h-[80vh] flex-col`} data-testid="address-barangay-sheet">
        <div className={Sam.sheet.handle} />
        <div className={`${Sam.sheet.header} flex items-center justify-between gap-2 px-4 py-3`}>
          <span className="min-w-0 truncate sam-text-body font-bold text-sam-fg">
            {t("addr_brgy_pick")}
            {cityLabel ? <span className="ml-1.5 sam-text-helper font-medium text-sam-muted">{cityLabel}</span> : null}
          </span>
          {isManila && sub ? (
            <button
              type="button"
              onClick={() => {
                setSub(null);
                setQuery("");
              }}
              className={`shrink-0 sam-text-body-secondary font-semibold text-sam-primary ${Sam.focusRing}`}
              data-testid="address-barangay-change-sub"
            >
              {t("addr_brgy_change_district")}
            </button>
          ) : null}
        </div>
        <div className="px-4 pb-2">
          {subName ? <p className="mb-2 sam-text-helper text-sam-muted">{t("addr_brgy_district_prefix", { name: subName })}</p> : null}
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isManila ? t("addr_brgy_search_number_ph") : t("addr_brgy_search_ph")}
            className={`${Sam.input.base} ${Sam.focusRing} h-[48px] w-full rounded-ui-rect text-[16px]`}
            data-testid="address-barangay-search"
            enterKeyHint="search"
          />
        </div>
        <ul className={`${Sam.sheet.body} min-h-0 flex-1 overflow-y-auto pb-[max(16px,env(safe-area-inset-bottom))]`}>
          {showSubList
            ? options.submunicipalities.map((s) => (
                <li key={s.code}>
                  <button
                    type="button"
                    onClick={() => setSub(s.code)}
                    className={`sam-press flex w-full items-center justify-between px-4 py-3 text-left sam-text-body text-sam-fg ${Sam.focusRing}`}
                  >
                    {s.name}
                    <span className="sam-text-helper text-sam-muted">
                      {t("addr_brgy_count", { n: String(options.barangays.filter((b) => b.sub === s.code).length) })}
                    </span>
                  </button>
                </li>
              ))
            : rows.map((b) => (
                <li key={b.code}>
                  <button
                    type="button"
                    onClick={() => onPick(b)}
                    className={`sam-press block w-full px-4 py-3 text-left sam-text-body text-sam-fg ${Sam.focusRing}`}
                    data-testid="address-barangay-option"
                  >
                    {b.name}
                  </button>
                </li>
              ))}
          {!showSubList && rows.length === 0 ? (
            <li className="px-4 py-6 text-center sam-text-body-secondary text-sam-muted">{t("addr_brgy_no_match")}</li>
          ) : null}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
