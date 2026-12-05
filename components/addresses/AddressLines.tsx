import { formatAddress, type AddressRecord } from "@/lib/addresses/address-format";

/**
 * 주소 전체 단계 화면 부품 하나 — 주소 단일 정의 2단계 (설계 §5 「화면 부품도 하나」)
 * 주소록 행·결제 행·주문 상세·매장 상세·사장님 사이드바·관리자 패널이 같은 부품을 쓴다.
 * 찾아오는 길·배달 요청은 배달 화면이 이 부품 아래 따로 둔다.
 */
export function AddressLines(props: {
  record: AddressRecord | null | undefined;
  /** 제목 줄 숨김 — 제목을 다른 곳(카드 머리)에 이미 그린 경우 */
  hideTitle?: boolean;
  className?: string;
  titleClassName?: string;
  addressClassName?: string;
  detailClassName?: string;
  testId?: string;
}) {
  const f = formatAddress(props.record, "full");
  if (!f.title && !f.address && !f.detail) return null;
  return (
    <span className={props.className ?? "block min-w-0"} data-testid={props.testId}>
      {!props.hideTitle && f.title ? (
        <span className={props.titleClassName ?? "block sam-text-body font-bold leading-snug text-sam-fg"}>{f.title}</span>
      ) : null}
      {f.address ? (
        <span className={props.addressClassName ?? "mt-0.5 block sam-text-body-secondary leading-snug text-sam-muted"}>{f.address}</span>
      ) : null}
      {f.detail ? (
        <span className={props.detailClassName ?? "mt-0.5 block sam-text-body-secondary leading-snug text-sam-fg"}>{f.detail}</span>
      ) : null}
    </span>
  );
}
