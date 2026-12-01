"use client";

import type { AppSettings } from "@/lib/types/admin-settings";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

/**
 * 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01): 앱이 읽는 칸만 — 자동 만료·가격 제안·끌올·끌올 쿨다운은 읽는 코드 0곳이라 뺐다.
 * (가격 제안은 글마다 `is_price_offer` 로 정한다.)
 */
interface ProductPolicyFormProps {
  values: Pick<AppSettings, "maxProductImages">;
  onChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export function ProductPolicyForm({ values, onChange }: ProductPolicyFormProps) {
  const { t } = useI18n();

  return (
    <div className="space-y-4">
      <p className="sam-text-body-secondary text-sam-muted">{t("admin_settings_product_intro")}</p>
      <div>
        <label className="block sam-text-body-secondary font-medium text-sam-fg">
          {t("admin_settings_product_max_images")}
        </label>
        <input
          type="number"
          min={1}
          value={values.maxProductImages}
          onChange={(e) => onChange("maxProductImages", Number(e.target.value) || 0)}
          className="mt-1 w-full max-w-xs rounded border border-sam-border px-3 py-2 sam-text-body text-sam-fg"
        />
        <p className="mt-1 sam-text-helper text-sam-muted">{t("admin_settings_scope_write_screen_only")}</p>
      </div>
    </div>
  );
}
