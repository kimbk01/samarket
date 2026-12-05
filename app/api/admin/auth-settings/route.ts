import { NextRequest } from "next/server";
import { invalidateHubLoginMethodsCache } from "@/lib/hub/load-hub-public-config.server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { jsonError, jsonOk } from "@/lib/http/api-route";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { loadAuthLoginSettings, type AuthLoginSetting, type LoginSettingProvider } from "@/lib/auth/login-settings";
import { DEFAULT_AUTH_DUPLICATE_LOGIN_POLICY, loadAuthDuplicateLoginPolicy, type AuthDuplicateLoginPolicy } from "@/lib/auth/session-policy";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { adminServerText } from "@/lib/i18n/admin-server-language";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROVIDERS = new Set<LoginSettingProvider>(["password", "google", "kakao", "naver", "apple"]);

function isPolicyTableUnavailable(error: { message?: string; code?: string } | null | undefined): boolean {
  const message = String(error?.message ?? "").toLowerCase();
  if (error?.code === "42P01") return true;
  if (String(error?.code ?? "").startsWith("PGRST") && message.includes("auth_duplicate_login_policy")) return true;
  return (
    message.includes("auth_duplicate_login_policy") &&
    (message.includes("does not exist") ||
      message.includes("schema cache") ||
      message.includes("could not find"))
  );
}

function auditLoginSettings(rows: AuthLoginSetting[]) {
  return rows.map((row) => ({
    provider: row.provider,
    label: row.label,
    enabled: row.enabled,
    sort_order: row.sort_order,
  }));
}

function auditSessionPolicy(policy: AuthDuplicateLoginPolicy) {
  return {
    compare_same_login_id: policy.compare_same_login_id,
    compare_same_device: policy.compare_same_device,
    compare_same_browser: policy.compare_same_browser,
    compare_same_ip: policy.compare_same_ip,
  };
}

/** V3-09: 로그인 수단 설정 — 전체 회원 로그인에 영향 → settings 권한 (auth-phone 과 동일 키). */
export async function GET() {
  const admin = await requireAdminPermission("settings");
  if (!admin.ok) return admin.response;
  try {
    const settings = await loadAuthLoginSettings();
    const sessionPolicy = await loadAuthDuplicateLoginPolicy();
    return jsonOk({ settings, sessionPolicy });
  } catch (error) {
    // 어드민 감사 9단계 SY8: 원문은 서버 로그만, 응답은 고정 코드 (운영에서 내던 temporarily_unavailable 그대로)
    return internalErrorResponse("temporarily_unavailable", "[/api/admin/auth-settings GET]", error);
  }
}

export async function PUT(req: NextRequest) {
  const admin = await requireAdminPermission("settings");
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return jsonError("supabase_service_unconfigured", 503);
  }
  let body: { settings?: Array<Partial<AuthLoginSetting> & { provider?: string }> };
  let sessionPolicyInput: Partial<AuthDuplicateLoginPolicy> | null = null;
  try {
    const parsed = (await req.json()) as {
      settings?: Array<Partial<AuthLoginSetting> & { provider?: string }>;
      sessionPolicy?: Partial<AuthDuplicateLoginPolicy>;
    };
    body = { settings: parsed.settings };
    sessionPolicyInput = parsed.sessionPolicy ?? null;
  } catch {
    return jsonError("invalid_json", 400);
  }
  /**
   * 어드민 감사 5단계 SY4 (2026-12-03) — 로그인 수단 하나 저장은 그 수단 줄만 쓴다.
   * - 보낸 수단만 upsert 한다. 안 보낸 수단은 DB 값 그대로(예전: 기본값으로 덮어 꺼 둔 수단이 다시 켜질 수 있었다).
   * - 중복 로그인 정책은 `sessionPolicy` 를 보낼 때만 쓴다(수단 저장이 정책 화면의 저장 안 한 수정까지 쓰던 결함).
   * 둘 다 없으면 400.
   */
  const input = Array.isArray(body.settings) ? body.settings : [];
  if (input.length === 0 && !sessionPolicyInput) {
    return jsonError(await adminServerText("admin_api_auth_settings_array_required"), 400);
  }
  for (const item of input) {
    if (!PROVIDERS.has(String(item.provider ?? "").trim().toLowerCase() as LoginSettingProvider)) {
      return jsonError("invalid_provider", 400);
    }
  }
  const now = new Date().toISOString();
  let beforeSettings: AuthLoginSetting[];
  try {
    beforeSettings = await loadAuthLoginSettings();
  } catch {
    // 지금 값을 모르면 섞어 쓰지 않는다 (기본값으로 덮지 않음)
    return jsonError("auth_settings_load_failed", 503);
  }
  const touched = new Set<string>();
  const merged = beforeSettings.map((base) => {
    const incoming = input.find((item) => String(item.provider ?? "").trim().toLowerCase() === base.provider);
    if (!incoming) return base;
    touched.add(base.provider);
    return {
      id: base.id,
      provider: base.provider,
      label: String(incoming.label ?? base.label).trim() || base.label,
      enabled: incoming.enabled === undefined ? base.enabled : incoming.enabled === true,
      sort_order: Math.max(1, Number.isFinite(Number(incoming.sort_order)) ? Number(incoming.sort_order) : base.sort_order),
      updated_at: now,
    };
  });
  if (input.length > 0 && merged.every((item) => item.enabled !== true)) {
    return jsonError(await adminServerText("admin_api_auth_settings_min_one"), 400);
  }
  const currentSessionPolicy = await loadAuthDuplicateLoginPolicy().catch(() => DEFAULT_AUTH_DUPLICATE_LOGIN_POLICY);
  const sessionPolicy: AuthDuplicateLoginPolicy = {
    ...currentSessionPolicy,
    ...(sessionPolicyInput ?? {}),
    id: DEFAULT_AUTH_DUPLICATE_LOGIN_POLICY.id,
    compare_same_login_id:
      sessionPolicyInput?.compare_same_login_id === undefined
        ? currentSessionPolicy.compare_same_login_id
        : sessionPolicyInput.compare_same_login_id === true,
    compare_same_device:
      sessionPolicyInput?.compare_same_device === undefined
        ? currentSessionPolicy.compare_same_device
        : sessionPolicyInput.compare_same_device === true,
    compare_same_browser:
      sessionPolicyInput?.compare_same_browser === undefined
        ? currentSessionPolicy.compare_same_browser
        : sessionPolicyInput.compare_same_browser === true,
    compare_same_ip:
      sessionPolicyInput?.compare_same_ip === undefined
        ? currentSessionPolicy.compare_same_ip
        : sessionPolicyInput.compare_same_ip === true,
  };
  const rowsToWrite = merged.filter((item) => touched.has(item.provider));
  if (rowsToWrite.length > 0) {
    const { error } = await sb.from("auth_login_settings").upsert(
      rowsToWrite.map((item) => ({
        id: item.id,
        provider: item.provider,
        label: item.label,
        enabled: item.enabled,
        sort_order: item.sort_order,
        updated_at: now,
      })),
      { onConflict: "provider" }
    );
    if (error) {
      return internalErrorResponse("auth_settings_update_failed", "[/api/admin/auth-settings PUT]", error);
    }
    invalidateHubLoginMethodsCache();
  }
  if (sessionPolicyInput) {
    const { error: policyError } = await sb.from("auth_duplicate_login_policy").upsert(
      {
        id: sessionPolicy.id,
        compare_same_login_id: sessionPolicy.compare_same_login_id,
        compare_same_device: sessionPolicy.compare_same_device,
        compare_same_browser: sessionPolicy.compare_same_browser,
        compare_same_ip: sessionPolicy.compare_same_ip,
        updated_at: now,
      },
      { onConflict: "id" }
    );
    if (policyError && !isPolicyTableUnavailable(policyError)) {
      return internalErrorResponse("duplicate_login_policy_update_failed", "[/api/admin/auth-settings PUT]", policyError);
    }
  }
  try {
    const settings = await loadAuthLoginSettings();
    const refreshedSessionPolicy = await loadAuthDuplicateLoginPolicy();
    await appendAdminRouteAudit(admin.sb, req, {
      actorId: admin.actor.userId,
      targetType: "auth_login_settings",
      targetId: "global",
      action: "auth_settings.update",
      before: {
        settings: auditLoginSettings(beforeSettings),
        session_policy: auditSessionPolicy(currentSessionPolicy),
      },
      after: {
        changed_providers: [...touched],
        session_policy_changed: Boolean(sessionPolicyInput),
        settings: auditLoginSettings(settings),
        session_policy: auditSessionPolicy(refreshedSessionPolicy),
      },
    });
    return jsonOk({ settings, sessionPolicy: refreshedSessionPolicy });
  } catch (loadError) {
    return internalErrorResponse("temporarily_unavailable", "[/api/admin/auth-settings PUT]", loadError);
  }
}
