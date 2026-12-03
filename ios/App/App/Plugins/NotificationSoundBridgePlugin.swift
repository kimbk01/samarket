import AVFoundation
import Capacitor
import Foundation

/**
 * 알림 3단계 3-2 (2026-12-03) — iPhone 일반 알림 맞춤 소리 받아 두기.
 * 설계: docs/audit/admin-notifications-stage3-design-2026-12-03.md C.
 *
 * - 웹(`native-notification-sound-channel-sync.ts`)이 어드민 SSOT 스냅샷의 맞춤 음원 목록을 Android 와 같은 메서드
 *   `syncEventSounds({ entries })` 로 넘긴다. 이 플러그인은 음원을 받아 30초 이하 Linear PCM caf 로 바꿔
 *   앱 `Library/Sounds/dibay_n_<assetId>.caf` 에 둔다. 서버는 새 빌드 기기에만 `aps.sound` 로 이 이름을 지정한다
 *   (`lib/push/dispatch/ios-notification-custom-sound.ts` — 파일 이름 규칙 동일).
 * - 같은 파일(이름·주소 같음)이 이미 있으면 건너뛰고, 목록에 없는 `dibay_n_*` 파일은 지운다.
 * - 접두 `dibay_n_` = 알림 전용. 통화 벨(CallKit)·통화 파일·call_* 이벤트는 다루지 않는다.
 * - 앱 그룹·알림 확장·프로비저닝 변경 없음(앱 본체 Library 폴더).
 * - 구 iOS 앱에는 이 플러그인이 없어 웹 호출이 UNIMPLEMENTED → 웹이 조용히 끝낸다(기본음 그대로).
 *
 * 4단계 C (2026-12-03, docs/audit/admin-notifications-stage4-call-ring-design-2026-12-03.md) — 통화 벨 전용 메서드
 * `syncCallRingSounds({ entries })` 추가: 같은 받기·caf 변환으로 `Library/Sounds/dibay_c_<assetId>.caf` 를 둔다.
 * - 대상은 `call_incoming_*` 만, 정리는 `dibay_c_*` 만(알림 `dibay_n_*` 과 서로 지우지 않음). manifest 키도 따로.
 * - 이 메서드는 파일만 둔다. CallKit 쪽(`CallKitProvider`·`VoIPPushRegistry`)은 바꾸지 않는다 — 서버가 VoIP `ios_sound_name`
 *   으로 이름을 줄 때 기존 `applyIncomingRingtoneSsot` 가 그대로 쓴다. 서버 기준 빌드가 null(꺼짐)인 동안 웹은 이 메서드를
 *   부르지 않는다(`lib/notifications/native-call-ring-sound-sync.ts`).
 *
 * CAPBridgedPlugin — registered natively in DibayRootBridgeViewController.makeAppTargetPlugins().
 */
@objc(NotificationSoundBridgePlugin)
public class NotificationSoundBridgePlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "NotificationSoundBridgePlugin"
  public let jsName = "NotificationSoundBridge"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "syncEventSounds", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "syncCallRingSounds", returnType: CAPPluginReturnPromise),
  ]

  /** 알림 전용 파일 접두 — 서버 `IOS_NOTIFICATION_SOUND_FILE_PREFIX` 와 같은 값. */
  static let filePrefix = "dibay_n_"
  /** iOS 알림 소리 상한 30초 — 여유를 두고 자른다. */
  static let maxSeconds: Double = 29.5
  /** Android `DibayNotificationSoundChannelStore.MAX_SOUND_BYTES` 와 같은 받기 상한. */
  static let maxDownloadBytes = 2 * 1024 * 1024
  static let manifestDefaultsKey = "dibay_notification_sound_files_v1"
  /** 4단계 C — 통화 벨 전용 파일 접두. 서버 `IOS_CALL_RING_FILE_PREFIX` 와 같은 값. */
  static let callFilePrefix = "dibay_c_"
  static let callManifestDefaultsKey = "dibay_call_ring_sound_files_v1"
  private static let syncQueue = DispatchQueue(label: "com.dibay.notification-sound-sync", qos: .utility)

  struct Entry: Equatable {
    let fileName: String
    let url: URL
  }

  // MARK: - JS

  @objc func syncEventSounds(_ call: CAPPluginCall) {
    guard let raw = call.getArray("entries") else {
      call.reject("entries_required")
      return
    }
    let entries = Self.desiredEntries(raw.compactMap { $0 as? JSObject })
    Self.syncQueue.async {
      let summary = Self.sync(entries: entries)
      var ret: JSObject = ["ok": true]
      for (key, value) in summary { ret[key] = value }
      call.resolve(ret)
    }
  }

  /** 4단계 C — 통화 벨 파일(`dibay_c_*`)만 동기화. 알림 파일은 건드리지 않는다. */
  @objc func syncCallRingSounds(_ call: CAPPluginCall) {
    guard let raw = call.getArray("entries") else {
      call.reject("entries_required")
      return
    }
    let entries = Self.desiredCallEntries(raw.compactMap { $0 as? JSObject })
    Self.syncQueue.async {
      let summary = Self.sync(entries: entries, prefix: Self.callFilePrefix, manifestKey: Self.callManifestDefaultsKey)
      var ret: JSObject = ["ok": true]
      for (key, value) in summary { ret[key] = value }
      call.resolve(ret)
    }
  }

  // MARK: - Pure helpers

  /** assetId → `dibay_n_<assetId>.caf`. 영문·숫자·`_`·`-` 밖 문자는 `_` (서버 `iosNotificationSoundFileName` 과 같은 규칙). */
  static func fileName(forAssetId assetId: String) -> String? {
    return fileName(forAssetId: assetId, prefix: filePrefix)
  }

  /** 접두 공용 — 서버 `iosSoundFileNameWithPrefix` 와 같은 규칙(알림 `dibay_n_` · 통화 벨 `dibay_c_`). */
  static func fileName(forAssetId assetId: String, prefix: String) -> String? {
    let id = assetId.trimmingCharacters(in: .whitespacesAndNewlines)
    if id.isEmpty { return nil }
    let allowed = Set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")
    let safe = String(id.map { allowed.contains($0) ? $0 : "_" })
    return "\(prefix)\(safe).caf"
  }

  /** 웹 항목 → 받을 파일(이름 → https 주소). call_* 이벤트·빈 주소·https 아님은 제외, 같은 파일은 1개. */
  static func desiredEntries(_ raw: [JSObject]) -> [Entry] {
    var out: [Entry] = []
    var seen = Set<String>()
    for e in raw {
      let eventKey = ((e["eventKey"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if eventKey.isEmpty || eventKey.hasPrefix("call_") { continue }
      let urlString = ((e["url"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      guard urlString.hasPrefix("https://"), let url = URL(string: urlString) else { continue }
      guard let name = fileName(forAssetId: (e["assetId"] as? String) ?? "") else { continue }
      if seen.contains(name) { continue }
      seen.insert(name)
      out.append(Entry(fileName: name, url: url))
    }
    return out
  }

  /** 4단계 C — 웹 항목 → 받을 통화 벨 파일. `call_incoming_*` 만, https 만, 같은 파일은 1개. */
  static func desiredCallEntries(_ raw: [JSObject]) -> [Entry] {
    var out: [Entry] = []
    var seen = Set<String>()
    for e in raw {
      let eventKey = ((e["eventKey"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if !eventKey.hasPrefix("call_incoming_") { continue }
      let urlString = ((e["url"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      guard urlString.hasPrefix("https://"), let url = URL(string: urlString) else { continue }
      guard let name = fileName(forAssetId: (e["assetId"] as? String) ?? "", prefix: callFilePrefix) else { continue }
      if seen.contains(name) { continue }
      seen.insert(name)
      out.append(Entry(fileName: name, url: url))
    }
    return out
  }

  /** 받은 음원의 확장자 — AVAudioFile 이 형식을 알아보게 임시 파일 이름에 붙인다. */
  static func downloadExtension(for url: URL) -> String {
    let ext = url.pathExtension.lowercased()
    return ["mp3", "wav", "m4a", "aac", "caf", "aiff", "aif"].contains(ext) ? ext : "mp3"
  }

  // MARK: - Sync

  static func soundsDirectory() -> URL? {
    guard let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first else { return nil }
    return library.appendingPathComponent("Sounds", isDirectory: true)
  }

  static func sync(entries: [Entry]) -> [String: Int] {
    return sync(entries: entries, prefix: filePrefix, manifestKey: manifestDefaultsKey)
  }

  /** 접두별 동기화 — 정리는 그 접두 파일만(알림·통화 벨이 서로 지우지 않음). */
  static func sync(entries: [Entry], prefix: String, manifestKey: String) -> [String: Int] {
    var updated = 0, unchanged = 0, removed = 0, failed = 0
    let fm = FileManager.default
    guard let dir = soundsDirectory() else { return ["failed": entries.count] }
    do {
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
    } catch {
      NSLog("[DibayNotifSound] sounds_dir_failed error=\(error.localizedDescription)")
      return ["failed": entries.count]
    }
    var manifest = (UserDefaults.standard.dictionary(forKey: manifestKey) as? [String: String]) ?? [:]
    let wanted = Set(entries.map { $0.fileName })

    for entry in entries {
      let dest = dir.appendingPathComponent(entry.fileName)
      if fm.fileExists(atPath: dest.path), manifest[entry.fileName] == entry.url.absoluteString {
        unchanged += 1
        continue
      }
      if install(entry: entry, into: dest) {
        manifest[entry.fileName] = entry.url.absoluteString
        updated += 1
      } else {
        // 기존 파일(마지막 정상값)은 그대로 둔다 — 새 음원 반영 실패만 센다.
        failed += 1
      }
    }

    // 목록에 없는 같은 접두 파일만 정리 (알림 dibay_n_* / 통화 벨 dibay_c_* — 다른 소리 파일은 건드리지 않음).
    let existing = (try? fm.contentsOfDirectory(atPath: dir.path)) ?? []
    for name in existing where name.hasPrefix(prefix) && !wanted.contains(name) {
      do {
        try fm.removeItem(at: dir.appendingPathComponent(name))
        removed += 1
      } catch {
        NSLog("[DibayNotifSound] remove_failed name=\(name)")
      }
    }
    manifest = manifest.filter { wanted.contains($0.key) }
    UserDefaults.standard.set(manifest, forKey: manifestKey)

    let summary = ["updated": updated, "unchanged": unchanged, "removed": removed, "failed": failed]
    NSLog("[DibayNotifSound] sync prefix=\(prefix) \(summary)")
    return summary
  }

  private static func install(entry: Entry, into dest: URL) -> Bool {
    let fm = FileManager.default
    let tmpDir = fm.temporaryDirectory
    let token = UUID().uuidString
    let downloaded = tmpDir.appendingPathComponent("dibay_n_dl_\(token).\(downloadExtension(for: entry.url))")
    let converted = tmpDir.appendingPathComponent("dibay_n_cv_\(token).caf")
    defer {
      try? fm.removeItem(at: downloaded)
      try? fm.removeItem(at: converted)
    }
    guard download(entry.url, to: downloaded) else {
      NSLog("[DibayNotifSound] download_failed name=\(entry.fileName)")
      return false
    }
    do {
      try convertToCaf(input: downloaded, output: converted, maxSeconds: maxSeconds)
      if fm.fileExists(atPath: dest.path) { try fm.removeItem(at: dest) }
      try fm.moveItem(at: converted, to: dest)
      return true
    } catch {
      NSLog("[DibayNotifSound] convert_failed name=\(entry.fileName) error=\(error.localizedDescription)")
      return false
    }
  }

  /** 백그라운드 큐에서만 부른다(동기 대기). 2MB 초과·빈 파일·HTTP 오류는 실패. */
  private static func download(_ url: URL, to dest: URL) -> Bool {
    let semaphore = DispatchSemaphore(value: 0)
    var ok = false
    let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
    let task = URLSession.shared.downloadTask(with: request) { tmp, response, error in
      defer { semaphore.signal() }
      guard error == nil, let tmp, let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
        return
      }
      let size = ((try? FileManager.default.attributesOfItem(atPath: tmp.path))?[.size] as? NSNumber)?.intValue ?? 0
      guard size > 0, size <= maxDownloadBytes else { return }
      do {
        if FileManager.default.fileExists(atPath: dest.path) { try FileManager.default.removeItem(at: dest) }
        try FileManager.default.moveItem(at: tmp, to: dest)
        ok = true
      } catch {
        ok = false
      }
    }
    task.resume()
    if semaphore.wait(timeout: .now() + 30) == .timedOut {
      task.cancel()
      return false
    }
    return ok
  }

  enum ConvertError: Error {
    case emptyAudio
    case bufferUnavailable
  }

  /** 받은 음원 → 16bit Linear PCM caf (iOS 알림 소리 형식), 최대 maxSeconds 초. */
  static func convertToCaf(input: URL, output: URL, maxSeconds: Double) throws {
    let source = try AVAudioFile(forReading: input)
    let format = source.processingFormat
    let maxFrames = AVAudioFramePosition(maxSeconds * format.sampleRate)
    let total = min(source.length, maxFrames)
    if total <= 0 { throw ConvertError.emptyAudio }
    let settings: [String: Any] = [
      AVFormatIDKey: kAudioFormatLinearPCM,
      AVSampleRateKey: format.sampleRate,
      AVNumberOfChannelsKey: format.channelCount,
      AVLinearPCMBitDepthKey: 16,
      AVLinearPCMIsFloatKey: false,
      AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsNonInterleaved: false,
    ]
    if FileManager.default.fileExists(atPath: output.path) { try FileManager.default.removeItem(at: output) }
    // 쓰기 파일은 이 함수 안에서만 살아 있다 — 함수가 끝나면 닫혀 디스크에 다 써진다.
    let dest = try AVAudioFile(
      forWriting: output,
      settings: settings,
      commonFormat: format.commonFormat,
      interleaved: format.isInterleaved
    )
    let chunk: AVAudioFrameCount = 8192
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else {
      throw ConvertError.bufferUnavailable
    }
    var remaining = total
    while remaining > 0 {
      let toRead = AVAudioFrameCount(min(AVAudioFramePosition(chunk), remaining))
      try source.read(into: buffer, frameCount: toRead)
      if buffer.frameLength == 0 { break }
      try dest.write(from: buffer)
      remaining -= AVAudioFramePosition(buffer.frameLength)
    }
  }
}
