import { isTrustedUploadUrl } from "@/lib/media/uploadMedia";

/** Added to a Tether support reply to show the wrong-email form under it. Never shown as text. */
export const EMAIL_FIX_FORM_MARKER = "[[form:email-fix]]";

export const SUPPORT_MESSAGE_MAX = 4000;
export const SUPPORT_FILES_MAX = 4;

// Files sent with a support message live in its text, one marker each.
const FILE_MARKER = /\s*\[\[file:([^\]\s]+)\]\]/g;

export function hasEmailFixForm(content: string): boolean {
  return content.includes(EMAIL_FIX_FORM_MARKER);
}

export function stripSupportMarkers(content: string): string {
  return content.split(EMAIL_FIX_FORM_MARKER).join("").replace(FILE_MARKER, "").trimEnd();
}

/** The files a request asked to attach, keeping only ones uploaded to Disband. */
export function supportFilesFrom(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(isTrustedUploadUrl).slice(0, SUPPORT_FILES_MAX) : [];
}

export function withSupportFiles(text: string, urls: string[]): string {
  return [text, ...urls.map((url) => `[[file:${url}]]`)].filter(Boolean).join("\n");
}

/** The links to a message's files. Anything not uploaded to Disband is left out. */
export function supportFilesIn(content: string): string[] {
  return supportFilesFrom([...content.matchAll(FILE_MARKER)].map((match) => match[1]));
}

export function isImageFile(url: string): boolean {
  return /\.(png|jpe?g|gif|webp|avif|heic|heif)$/i.test(url);
}
