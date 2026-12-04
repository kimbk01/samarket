"use client";

/**
 * 정보 공유 어드민 글 사진 줄 (설계 §4-3 C2·C8 · 시안 §4-5 「＋ 추가 · 끌어서 순서 · 최대 30장」).
 * 업로드는 회원 글쓰기와 같은 `/api/philife/upload-image`(post-images 저장소 · 같은 크기 줄이기) 를 쓴다.
 * 순서는 화면 안에서만 바꾸고, 저장은 상위 화면의 「수정 저장」·「게시」 한 번으로 서버에 보낸다.
 * `lockedUrls` = 본문 안 사진 — 회원 글 images SSOT 처럼 본문 순서가 우선이라 끌어서 옮기지 않는다.
 */
import { useRef, useState, type DragEvent } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { uploadCommunityImageFile } from "@/lib/philife/client-image-resize";
import { communityImageUploadErrorKey } from "@/lib/philife/community-image-upload-error";
import { philifeUploadImageUrl } from "@/lib/philife/api";
import { COMMUNITY_MEMBER_POST_MAX_IMAGES } from "@/lib/philife/post-body-images";

/** 끌어 놓기 — `from` 칸을 `to` 칸 자리로 옮긴 새 배열 (잠긴 칸은 제자리) */
export function movePhoto(list: readonly string[], from: number, to: number, locked: ReadonlySet<string> = new Set()): string[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list.slice();
  if (locked.has(list[from]!) || locked.has(list[to]!)) return list.slice();
  const free = list.filter((u) => !locked.has(u));
  const fromFree = free.indexOf(list[from]!);
  const toFree = free.indexOf(list[to]!);
  const [moved] = free.splice(fromFree, 1);
  free.splice(toFree, 0, moved!);
  let k = 0;
  return list.map((u) => (locked.has(u) ? u : free[k++]!));
}

export function CommunityPostPhotoStrip({
  images,
  onChange,
  disabled,
  lockedUrls,
  isNew,
  onRemove,
  removeDisabled,
  removeTitle,
  max = COMMUNITY_MEMBER_POST_MAX_IMAGES,
}: {
  images: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  lockedUrls?: ReadonlySet<string>;
  /** 아직 저장 안 된 새 사진 표시 */
  isNew?: (url: string) => boolean;
  /** 빼기 — 없으면 화면 안 목록에서만 뺀다 */
  onRemove?: (url: string) => void;
  removeDisabled?: (url: string) => boolean;
  removeTitle?: (url: string) => string | undefined;
  max?: number;
}) {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [err, setErr] = useState("");
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const locked = lockedUrls ?? new Set<string>();
  const full = images.length >= max;

  const onPick = async (files: File[]) => {
    if (!files.length) return;
    setErr("");
    let next = images.slice();
    for (const f of files) {
      if (next.length >= max) {
        setErr(t("admin_info_share_e_photos_limit", { max }));
        break;
      }
      setUploading((n) => n + 1);
      const r = await uploadCommunityImageFile(philifeUploadImageUrl(), f, {
        network: t("philife_write_err_network"),
        tooLarge: t("philife_write_err_image_too_large"),
        failed: t("philife_write_err_image_upload"),
        byCode: (code, status) => t(communityImageUploadErrorKey(code, status), { max: String(max) }),
      });
      setUploading((n) => n - 1);
      if (r.ok) {
        // 성공분은 바로 반영 — 뒤 파일이 실패해도 앞 사진을 잃지 않는다 (회원 글쓰기와 같음)
        next = [...next, r.url];
        onChange(next);
      } else {
        setErr(r.error);
      }
    }
  };

  const onDrop = (to: number) => (e: DragEvent) => {
    e.preventDefault();
    if (dragFrom === null) return;
    onChange(movePhoto(images, dragFrom, to, locked));
    setDragFrom(null);
  };

  return (
    <div className="space-y-1" data-community-post-photos="1">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[12px] font-medium text-sam-muted">
          {t("admin_info_share_e_photos_label")} {images.length}/{max}
        </span>
        <span className="text-[12px] text-sam-muted">{t("admin_info_share_e_photos_hint", { max })}</span>
      </div>
      <ul className="flex flex-wrap gap-2">
        {images.map((url, i) => {
          const isLocked = locked.has(url);
          return (
            <li
              key={url}
              className={`flex w-24 flex-col gap-1 ${dragFrom === i ? "opacity-50" : ""}`}
              draggable={!disabled && !isLocked}
              onDragStart={() => setDragFrom(i)}
              onDragEnd={() => setDragFrom(null)}
              onDragOver={(e) => {
                if (!isLocked) e.preventDefault();
              }}
              onDrop={onDrop(i)}
              data-community-post-photo={i}
            >
              <div
                className={`relative h-24 w-24 overflow-hidden rounded-ui-rect border border-sam-border ${
                  isLocked || disabled ? "" : "cursor-grab"
                }`}
                title={isLocked ? t("admin_info_share_e_photos_body_locked") : undefined}
              >
                <SamarketThumbnail roundedClassName="rounded-ui-rect" src={url} alt="" className="h-full w-full" size={96} />
                <span className="sam-text-xxs absolute left-1 top-1 rounded-ui-rect bg-sam-surface px-1 text-sam-fg">{i + 1}</span>
                {isNew?.(url) ? (
                  <span className="sam-text-xxs absolute bottom-1 left-1 rounded-ui-rect bg-sam-primary px-1 text-sam-on-primary">
                    {t("admin_info_share_e_photos_new")}
                  </span>
                ) : null}
              </div>
              {isLocked ? (
                <span className="sam-text-xxs text-sam-muted">{t("admin_info_share_e_photos_body_locked")}</span>
              ) : (
                <AdminActionButton
                  variant={onRemove ? "danger" : "neutral"}
                  size="sm"
                  className="w-full px-1 text-[12px]"
                  disabled={disabled || removeDisabled?.(url)}
                  title={removeTitle?.(url)}
                  onClick={() => (onRemove ? onRemove(url) : onChange(images.filter((u) => u !== url)))}
                >
                  {t("admin_info_share_e_photos_remove")}
                </AdminActionButton>
              )}
            </li>
          );
        })}
        <li>
          <AdminActionButton
            variant="neutral"
            className="h-24 w-24 border-dashed"
            disabled={disabled || full || uploading > 0}
            onClick={() => fileRef.current?.click()}
            data-community-post-photo-add="1"
          >
            {uploading > 0 ? t("admin_info_share_e_photos_uploading") : t("admin_info_share_e_photos_add")}
          </AdminActionButton>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              void onPick(files);
            }}
          />
        </li>
      </ul>
      {err ? <p className="text-[12px] text-sam-danger">{err}</p> : null}
    </div>
  );
}
