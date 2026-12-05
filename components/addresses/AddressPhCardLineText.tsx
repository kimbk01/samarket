"use client";

import type { AddressBookCardPresentation } from "@/lib/addresses/address-book-card-presentation";

type TextProps = {
  presentation: AddressBookCardPresentation | null;
  detailClassName?: string;
  bodyClassName?: string;
  emptyClassName?: string;
};

/** PH 주소록 compact flow — detail bold inline + rest; natural wrap (no nowrap/ellipsis). ADDRESS BOOK SSOT */
export function AddressPhCardLineText(props: TextProps) {
  const {
    presentation,
    detailClassName = "font-bold text-sam-fg",
    bodyClassName = "font-normal text-sam-fg",
    emptyClassName = "text-sam-muted",
  } = props;

  if (!presentation || (!presentation.gatePrefix && !presentation.streetBody)) {
    return <span className={emptyClassName}>—</span>;
  }

  return (
    <span className="inline whitespace-normal break-words leading-snug">
      {presentation.gatePrefix ? (
        <>
          <strong className={`inline font-bold ${detailClassName}`}>{presentation.gatePrefix}</strong>
          {presentation.streetBody ? ", " : null}
        </>
      ) : null}
      {presentation.streetBody ? (
        <span className={`inline font-normal ${bodyClassName}`}>{presentation.streetBody}</span>
      ) : null}
    </span>
  );
}
