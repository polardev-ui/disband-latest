import { isTrustedUploadUrl } from "@/lib/media/uploadMedia";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // DeepSeek's largest supported upload
const FETCH_TIMEOUT_MS = 15_000;

/** One of our own uploaded pictures as a data URL Tether can look at, or null. */
export async function uploadAsDataUrl(url: string): Promise<string | null> {
  if (!isTrustedUploadUrl(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" });
    if (!res.ok || Number(res.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) return null;
    const mime = res.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (!mime.startsWith("image/")) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.byteLength > MAX_IMAGE_BYTES ? null : `data:${mime};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}
