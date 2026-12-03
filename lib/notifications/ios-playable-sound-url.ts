/**
 * 알림 3단계 3-2 재감사 (2026-12-03) — iPhone 이 알림 소리로 변환·재생할 수 있는 음원 형식만.
 * 어드민 업로드는 ogg·webm 도 받지만 iOS(AVAudioFile)는 읽지 못한다 → 그런 음원은 받지 않고(웹 동기화) 서버도 이름을 지정하지 않는다
 * (지정하면 파일이 없어 기본음인데 어드민 표시와 어긋남). Swift `NotificationSoundBridgePlugin.downloadExtension` 허용 목록과 같다.
 */
export const IOS_PLAYABLE_SOUND_EXTENSIONS: ReadonlySet<string> = new Set(["mp3", "wav", "m4a", "aac", "caf", "aiff", "aif"]);

export function isIosPlayableSoundUrl(url: string | null | undefined): boolean {
  const raw = String(url ?? "").trim();
  if (!raw) return false;
  const path = raw.split(/[?#]/)[0] ?? "";
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  if (dot <= slash) return false;
  return IOS_PLAYABLE_SOUND_EXTENSIONS.has(path.slice(dot + 1).toLowerCase());
}
