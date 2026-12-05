package com.dibay.app;

import android.app.Activity;
import android.content.Context;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.review.ReviewInfo;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;

/**
 * Google Play In-App Review (official Play Core Review API) — 계정당 평생 1번 스토어 리뷰 카드.
 * 설계: docs/audit/app-store-review-prompt-design-2026-12-05.md
 *
 * - isStoreInstall: Play 스토어(com.android.vending)에서 설치한 앱인지. APK 직접 설치본은 카드가 뜨지 않으므로
 *   웹은 이 값이 false 면 서버 기록(계정당 1번)을 쓰지 않는다.
 * - requestReview: 카드 표시 요청. Play 가 한도·조건으로 안 띄울 수도 있고, 결과(별점 여부)는 알려 주지 않는다.
 *   Google 규정: 카드 앞·중에 질문 금지, 버튼으로 호출 금지 — 웹이 조건을 보고 자동으로만 부른다.
 */
@CapacitorPlugin(name = "DibayInAppReview")
public class DibayInAppReviewPlugin extends Plugin {
  private static final String PLAY_STORE_INSTALLER = "com.android.vending";

  private boolean flowInFlight = false;

  @PluginMethod
  public void isStoreInstall(PluginCall call) {
    JSObject ret = new JSObject();
    ret.put("storeInstall", PLAY_STORE_INSTALLER.equals(resolveInstaller(getContext())));
    call.resolve(ret);
  }

  @PluginMethod
  public void requestReview(PluginCall call) {
    Activity activity = getActivity();
    if (activity == null || activity.isFinishing()) {
      call.reject("activity_unavailable");
      return;
    }
    if (flowInFlight) {
      call.reject("flow_in_flight");
      return;
    }
    flowInFlight = true;
    ReviewManager manager = ReviewManagerFactory.create(getContext());
    manager
        .requestReviewFlow()
        .addOnCompleteListener(
            request -> {
              if (!request.isSuccessful()) {
                flowInFlight = false;
                call.reject("review_flow_request_failed");
                return;
              }
              ReviewInfo info = request.getResult();
              Activity current = getActivity();
              if (current == null || current.isFinishing()) {
                flowInFlight = false;
                call.reject("activity_unavailable");
                return;
              }
              manager
                  .launchReviewFlow(current, info)
                  .addOnCompleteListener(
                      launch -> {
                        flowInFlight = false;
                        JSObject ret = new JSObject();
                        // 카드가 실제로 보였는지·별점을 냈는지는 API 가 알려 주지 않는다 — 흐름 완료만.
                        ret.put("completed", true);
                        call.resolve(ret);
                      });
            });
  }

  private static String resolveInstaller(Context context) {
    try {
      PackageManager pm = context.getPackageManager();
      String pkg = context.getPackageName();
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        InstallSourceInfo info = pm.getInstallSourceInfo(pkg);
        return info.getInstallingPackageName();
      }
      //noinspection deprecation
      return pm.getInstallerPackageName(pkg);
    } catch (Exception e) {
      return null;
    }
  }
}
