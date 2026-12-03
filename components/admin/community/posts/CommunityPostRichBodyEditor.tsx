"use client";

/**
 * 서식 있는 회원 글 관리자 편집 (설계 §4-3 C3 「서식 유지 편집」).
 * 회원 글쓰기와 같은 편집기(`PhilifeBodyEditor` · Tiptap)·같은 블록 변환(`richBlocksToEditorDoc` → `RichDocSnapshot.blocks`)을 쓴다.
 * 저장은 블록(`contentBlocks`)으로 보내고 서버가 회원 글과 같은 `resolveMemberRichBody` 로 정제·평문(content)을 만든다 — 서식이 풀리지 않는다.
 */
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { ImportedContentBlock } from "@/lib/community/imported-content-blocks";
import { richBlocksToEditorDoc, type RichDocSnapshot } from "@/lib/philife/write-editor/rich-codec";
import { uploadCommunityImageFile } from "@/lib/philife/client-image-resize";
import { communityImageUploadErrorKey } from "@/lib/philife/community-image-upload-error";
import { philifeUploadImageFromUrl, philifeUploadImageUrl } from "@/lib/philife/api";
import { COMMUNITY_MEMBER_POST_MAX_IMAGES } from "@/lib/philife/post-body-images";
import type { PhilifeBodyEditorUploadResult } from "@/components/philife/write-editor/PhilifeBodyEditor";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";

const PhilifeBodyEditor = dynamic(() => import("@/components/philife/write-editor/PhilifeBodyEditor"), { ssr: false });

export function CommunityPostRichBodyEditor({
  initialBlocks,
  seedKey,
  ownerUserId,
  maxImages = COMMUNITY_MEMBER_POST_MAX_IMAGES,
  onChange,
}: {
  initialBlocks: ImportedContentBlock[];
  /** 바뀌면 편집기를 새 시드로 다시 연다 (취소·저장 뒤 다시 불러오기) */
  seedKey: string | number;
  /** 글쓴이 — 그 폴더 사진은 다시 올리지 않는다 */
  ownerUserId: string | null;
  maxImages?: number;
  onChange: (snapshot: RichDocSnapshot) => void;
}) {
  const { t } = useI18n();
  /** 어드민 감사 7단계 S5 — 편집기 안내(업로드 실패 등)는 공용 토스트 */
  const toast = useAdminToast();
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- seedKey 가 바뀔 때만 시드 문서를 다시 만든다
  const initialDoc = useMemo(() => richBlocksToEditorDoc(initialBlocks), [seedKey]);

  const uploadFile = async (f: File): Promise<PhilifeBodyEditorUploadResult> => {
    const r = await uploadCommunityImageFile(philifeUploadImageUrl(), f, {
      network: t("philife_write_err_network"),
      tooLarge: t("philife_write_err_image_too_large"),
      failed: t("philife_write_err_image_upload"),
      byCode: (code, status) => t(communityImageUploadErrorKey(code, status), { max: String(maxImages) }),
    });
    return r.ok ? { ok: true, url: r.url } : { ok: false, error: r.error };
  };

  const rehostUrl = async (raw: string, pageReferer?: string): Promise<PhilifeBodyEditorUploadResult> => {
    const failed = t("philife_write_err_image_upload");
    if (/^data:image\//i.test(raw)) {
      try {
        const blob = await (await fetch(raw)).blob();
        const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : blob.type === "image/gif" ? "gif" : "jpg";
        return uploadFile(new File([blob], `paste.${ext}`, { type: blob.type || "image/jpeg" }));
      } catch {
        return { ok: false, error: failed };
      }
    }
    try {
      const res = await fetch(philifeUploadImageFromUrl(), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: raw.startsWith("//") ? `https:${raw}` : raw, pageReferer: pageReferer || undefined }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; code?: string };
      if (res.ok && j.ok && j.url) return { ok: true, url: j.url };
      return { ok: false, error: j.code ? t(communityImageUploadErrorKey(j.code, res.status), { max: String(maxImages) }) : failed };
    } catch {
      return { ok: false, error: t("philife_write_err_network") };
    }
  };

  return (
    <div className="space-y-1" data-community-post-rich-editor="1">
      <p className="text-[12px] text-sam-muted">{t("admin_info_share_e_rich_hint")}</p>
      <div ref={setToolbarHost} className="flex flex-wrap gap-1" />
      <div className="min-h-[260px] rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5">
        <PhilifeBodyEditor
          key={String(seedKey)}
          initialDoc={initialDoc}
          ownerUserId={ownerUserId}
          maxImages={maxImages}
          formatToolbarHost={toolbarHost}
          labels={{
            placeholder: t("philife_write_content_placeholder"),
            uploading: t("philife_write_image_uploading"),
            failed: t("philife_write_image_failed"),
            retry: t("philife_write_image_retry"),
            remove: t("common_delete"),
            moveUp: t("philife_write_image_move_up"),
            moveDown: t("philife_write_image_move_down"),
            imageLimit: t("philife_write_err_image_limit", { max: String(maxImages) }),
            imageUnfetchable: (count) => t("philife_write_err_image_unfetchable", { count: String(count) }),
            caption: t("philife_write_image_caption"),
            captionEdit: t("philife_write_image_caption_edit"),
            captionSheetTitle: t("philife_write_image_caption_sheet_title"),
            captionDone: t("philife_write_caption_done"),
            heading: t("philife_write_fmt_heading"),
            headingGlyph: t("philife_write_fmt_heading_glyph"),
            bold: t("philife_write_fmt_bold"),
            italic: t("philife_write_fmt_italic"),
            bulletList: t("philife_write_fmt_bullet"),
            orderedList: t("philife_write_fmt_ordered"),
            quote: t("philife_write_fmt_quote"),
          }}
          uploadFile={uploadFile}
          rehostUrl={rehostUrl}
          onChange={onChange}
          onNotice={(message: string) => {
            if (message) toast.error(message);
          }}
          onReady={() => undefined}
        />
      </div>
    </div>
  );
}
