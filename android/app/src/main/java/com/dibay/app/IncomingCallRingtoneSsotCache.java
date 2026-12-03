package com.dibay.app;

import android.util.Log;
import java.util.concurrent.ConcurrentHashMap;

/** CallId-scoped admin SSOT ringtone policy+URL cache for FCM incoming-call native ringing. */
public final class IncomingCallRingtoneSsotCache {
  private static final String TAG = "DIBAY_CALL";

  public static final String POLICY_CUSTOM = "custom";
  public static final String POLICY_DEFAULT = "default";
  public static final String POLICY_SILENT = "silent";

  private static final class Entry {
    final String ringtoneUrl;
    final String callSoundEventKey;
    final String soundAssetId;
    final String ringtonePolicy;
    final String mediaType;

    Entry(
        String ringtoneUrl,
        String callSoundEventKey,
        String soundAssetId,
        String ringtonePolicy,
        String mediaType) {
      this.ringtoneUrl = ringtoneUrl;
      this.callSoundEventKey = callSoundEventKey;
      this.soundAssetId = soundAssetId;
      this.ringtonePolicy = ringtonePolicy;
      this.mediaType = mediaType;
    }
  }

  private static final ConcurrentHashMap<String, Entry> ENTRIES = new ConcurrentHashMap<>();

  /**
   * 어드민 알림음 4단계 B — 수신 벨 볼륨 비율(FCM {@code ringtone_volume}, 0.2~1). callId 별로 따로 둔다
   * (정책·URL 캐시 항목과 수명은 같고 {@link #clear} 에서 함께 지운다). 없으면 {@link #DEFAULT_VOLUME} = 지금 그대로.
   */
  public static final float DEFAULT_VOLUME = 1.0f;

  public static final float MIN_VOLUME = 0.2f;
  private static final ConcurrentHashMap<String, Float> VOLUMES = new ConcurrentHashMap<>();

  private IncomingCallRingtoneSsotCache() {}

  public static void putFromPayload(IncomingCallPayload payload) {
    if (payload == null || !payload.isValid()) return;
    put(
        payload.callId,
        payload.ringtoneUrl,
        payload.callSoundEventKey,
        payload.soundAssetId,
        payload.ringtonePolicy,
        payload.callType);
  }

  public static void put(
      String callId, String ringtoneUrl, String callSoundEventKey, String soundAssetId) {
    put(callId, ringtoneUrl, callSoundEventKey, soundAssetId, null, null);
  }

  public static void put(
      String callId,
      String ringtoneUrl,
      String callSoundEventKey,
      String soundAssetId,
      String ringtonePolicy,
      String mediaType) {
    String sid = normalize(callId);
    if (sid == null) return;

    String url = normalize(ringtoneUrl);
    String eventKey = normalize(callSoundEventKey);
    String assetId = normalize(soundAssetId);
    String policy = normalizePolicy(ringtonePolicy, url);
    String media = normalize(mediaType);
    if (url == null && eventKey == null && assetId == null && policy == null) {
      ENTRIES.remove(sid);
      return;
    }

    ENTRIES.put(sid, new Entry(url, eventKey, assetId, policy, media));
    Log.i(
        TAG,
        "[DIBAY_CALL] native_call_ringtone_ssot_cache_put callId="
            + sid
            + " eventKey="
            + safe(eventKey)
            + " assetId="
            + safe(assetId)
            + " policy="
            + safe(policy)
            + " mediaType="
            + safe(media)
            + " hasUrl="
            + (url != null));
  }

  /**
   * Resolve play policy for callId.
   * Cache miss → default (never silent) so Web hydrate without FCM still rings OS default.
   */
  public static String policyForCallId(String callId) {
    String sid = normalize(callId);
    if (sid == null) return POLICY_DEFAULT;
    Entry entry = ENTRIES.get(sid);
    if (entry == null) {
      Log.i(TAG, "[DIBAY_CALL] native_call_ringtone_ssot_cache_miss callId=" + sid);
      return POLICY_DEFAULT;
    }
    return entry.ringtonePolicy != null ? entry.ringtonePolicy : POLICY_DEFAULT;
  }

  public static String ringtoneUrlForCallId(String callId) {
    String sid = normalize(callId);
    if (sid == null) return null;

    Entry entry = ENTRIES.get(sid);
    if (entry == null || entry.ringtoneUrl == null) {
      Log.i(TAG, "[DIBAY_CALL] native_call_ringtone_ssot_cache_miss callId=" + sid);
      return null;
    }

    Log.i(
        TAG,
        "[DIBAY_CALL] native_call_ringtone_ssot_cache_hit callId="
            + sid
            + " eventKey="
            + safe(entry.callSoundEventKey)
            + " assetId="
            + safe(entry.soundAssetId)
            + " policy="
            + safe(entry.ringtonePolicy));
    return entry.ringtoneUrl;
  }

  public static void clear(String callId) {
    String sid = normalize(callId);
    if (sid != null) {
      ENTRIES.remove(sid);
      VOLUMES.remove(sid);
    }
  }

  public static void clearForTests() {
    ENTRIES.clear();
    VOLUMES.clear();
  }

  /**
   * FCM {@code ringtone_volume} 문자열 → 0.2~1 이면 그 값, 없거나 숫자가 아니거나 범위 밖이면 1.0(지금 그대로).
   * 서버는 0.2~1 만 보낸다 — 그 밖은 이상값으로 보고 원래 크기로 울린다(작게 울려 통화를 놓치지 않게).
   */
  static float parseVolume(String raw) {
    String v = normalize(raw);
    if (v == null) return DEFAULT_VOLUME;
    float f;
    try {
      f = Float.parseFloat(v);
    } catch (NumberFormatException e) {
      return DEFAULT_VOLUME;
    }
    if (Float.isNaN(f) || Float.isInfinite(f) || f < MIN_VOLUME || f > DEFAULT_VOLUME) {
      return DEFAULT_VOLUME;
    }
    return f;
  }

  /** 수신 FCM 처리 때 1회 — 값이 1.0(없음·이상값 포함)이면 저장하지 않는다. */
  public static void putVolume(String callId, String rawVolume) {
    String sid = normalize(callId);
    if (sid == null) return;
    float volume = parseVolume(rawVolume);
    if (volume >= DEFAULT_VOLUME) {
      VOLUMES.remove(sid);
      return;
    }
    VOLUMES.put(sid, volume);
    Log.i(TAG, "[DIBAY_CALL] native_call_ringtone_volume_put callId=" + sid + " volume=" + volume);
  }

  /** 벨 시작 때 — 저장값이 없으면 1.0. */
  public static float volumeForCallId(String callId) {
    String sid = normalize(callId);
    if (sid == null) return DEFAULT_VOLUME;
    Float v = VOLUMES.get(sid);
    return v != null ? v : DEFAULT_VOLUME;
  }

  /** Prefer explicit policy; if absent, URL present → custom else default. Never invent silent. */
  static String normalizePolicy(String ringtonePolicy, String url) {
    String p = normalize(ringtonePolicy);
    if (POLICY_SILENT.equals(p) || POLICY_CUSTOM.equals(p) || POLICY_DEFAULT.equals(p)) {
      return p;
    }
    if (url != null) return POLICY_CUSTOM;
    return POLICY_DEFAULT;
  }

  private static String normalize(String value) {
    if (value == null) return null;
    String trimmed = value.trim();
    return trimmed.isEmpty() ? null : trimmed;
  }

  private static String safe(String value) {
    return value == null ? "" : value;
  }
}
