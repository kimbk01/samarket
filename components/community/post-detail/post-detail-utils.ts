import { extractHashtagPreview } from "@/lib/community-feed/topic-feed-skin";

export function extractPostDetailHashtagsForDisplay(
  title: string,
  content: string,
  max = 8
): string[] {
  return extractHashtagPreview(`${title || ""}\n${content || ""}`.replace(/\0/g, ""), max);
}

const SAVED_KEY = "philife:post-saved:";

export function isPostSavedLocal(postId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SAVED_KEY + postId) === "1";
  } catch {
    return false;
  }
}

export function setPostSavedLocal(postId: string, saved: boolean) {
  try {
    if (saved) window.localStorage.setItem(SAVED_KEY + postId, "1");
    else window.localStorage.removeItem(SAVED_KEY + postId);
  } catch {
    /* ignore */
  }
}
