import { AdminAppLegalDocumentForm } from "@/components/admin/app/AdminAppLegalDocumentForm";
import { isAppLegalKind, isAppLegalLocale } from "@/lib/legal/app-legal-documents";

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function first(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

/** 새 문서 — `?kind=&locale=` 이 있으면 그 종류·언어로 시작 (약관 화면 종류×언어 칸의 [새 버전]). */
export default async function Page({ searchParams }: PageProps) {
  const sp = await searchParams;
  const kind = first(sp.kind);
  const locale = first(sp.locale);
  return (
    <AdminAppLegalDocumentForm
      initialKind={isAppLegalKind(kind) ? kind : undefined}
      initialLocale={isAppLegalLocale(locale) ? locale : undefined}
    />
  );
}
