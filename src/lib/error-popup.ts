"use client";

import { friendlyMessage } from "@/lib/friendly-errors";

/*
 The error popup: one call from anywhere shows a failure in plain words, in
 an animated card drawn by <ErrorPopupHost /> (mounted once in the root
 layout). Repeats of the same message while it's open don't stack.
*/

export interface ErrorPopup {
  id: number;
  title: string;
  message: string;
}

let current: ErrorPopup | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

/** Shows a failure. `message` may be raw error text: it is put into plain words. */
export function showErrorPopup(message: string | null | undefined, title = "Something went wrong") {
  const text = friendlyMessage(message);
  if (current && current.message === text && current.title === title) return;
  current = { id: nextId++, title, message: text };
  emit();
}

export function dismissErrorPopup() {
  current = null;
  emit();
}

export function currentErrorPopup(): ErrorPopup | null {
  return current;
}

export function subscribeErrorPopup(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
