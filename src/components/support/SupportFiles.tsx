"use client";

import { useRef, useState } from "react";
import { FileText, LoaderCircle, Paperclip, X } from "lucide-react";
import { friendlyMessage } from "@/lib/friendly-errors";
import { uploadMedia } from "@/lib/media/uploadMedia";
import { SUPPORT_FILES_MAX, isImageFile, supportFilesIn } from "@/lib/support/markers";
import styles from "./support.module.css";

interface SupportFile {
  id: string;
  name: string;
  url?: string;
  error?: string;
}

let nextId = 0;

/** The files being added to a support message. They upload as soon as they're picked. */
export function useSupportFiles() {
  const [files, setFiles] = useState<SupportFile[]>([]);

  function add(picked: Iterable<File>) {
    const room = SUPPORT_FILES_MAX - files.length;
    for (const file of Array.from(picked).slice(0, Math.max(0, room))) {
      const id = `file-${++nextId}`;
      const update = (change: Partial<SupportFile>) =>
        setFiles((current) => current.map((f) => (f.id === id ? { ...f, ...change } : f)));
      setFiles((current) => [...current, { id, name: file.name }]);
      uploadMedia(file).then(
        ({ url }) => update({ url }),
        (err) => update({ error: err instanceof Error ? friendlyMessage(err.message) : "Couldn't upload." }),
      );
    }
  }

  return {
    files,
    add,
    remove: (id: string) => setFiles((current) => current.filter((f) => f.id !== id)),
    replace: setFiles,
    urls: files.flatMap((f) => (f.url ? [f.url] : [])),
    uploading: files.some((f) => !f.url && !f.error),
    full: files.length >= SUPPORT_FILES_MAX,
  };
}

export type SupportFilesState = ReturnType<typeof useSupportFiles>;

export function AttachButton({ files, disabled }: { files: SupportFilesState; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" multiple hidden onChange={(e) => {
        files.add(e.target.files ?? []);
        e.target.value = "";
      }} />
      <button type="button" className={styles.attachButton} disabled={disabled || files.full}
        onClick={() => input.current?.click()} aria-label="Add photos or files"
        title={files.full ? `Up to ${SUPPORT_FILES_MAX} files` : "Add photos or files"}>
        <Paperclip size={19} />
      </button>
    </>
  );
}

/** Screenshots can be pasted straight into the message. */
export function pasteFiles(files: SupportFilesState) {
  return (e: React.ClipboardEvent) => {
    if (e.clipboardData.files.length === 0) return;
    e.preventDefault();
    files.add(e.clipboardData.files);
  };
}

export function PickedFiles({ files }: { files: SupportFilesState }) {
  if (files.files.length === 0) return null;
  return (
    <ul className={styles.pickedFiles}>
      {files.files.map((file) => (
        <li key={file.id} data-failed={file.error ? "" : undefined}>
          {file.url && isImageFile(file.url)
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={file.url} alt="" />
            : <span>{file.url || file.error ? <FileText size={17} /> : <LoaderCircle size={17} className={styles.spinner} />}</span>}
          <p>{file.name}{file.error && <small role="alert">{file.error}</small>}</p>
          <button type="button" onClick={() => files.remove(file.id)} aria-label={`Remove ${file.name}`}><X size={15} /></button>
        </li>
      ))}
    </ul>
  );
}

/** The files sent with a message, for the person and for the support team. */
export function SentFiles({ content }: { content: string }) {
  const urls = supportFilesIn(content);
  if (urls.length === 0) return null;
  return (
    <div className={styles.sentFiles}>
      {urls.map((url) => (
        <a key={url} href={url} target="_blank" rel="noopener noreferrer">
          {isImageFile(url)
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={url} alt="Attached picture" loading="lazy" />
            : <span><FileText size={17} />{url.split(".").pop()?.toUpperCase()} file</span>}
        </a>
      ))}
    </div>
  );
}
