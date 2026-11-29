/*
 Plain words for failures.

 Postgres, PostgREST and the browser all fail in their own jargon ("new row
 violates row-level security policy for table "messages"", "TypeError: Failed
 to fetch"), and that text used to reach the screen as-is. This turns it into
 something a person can act on.

 Messages we write ourselves (raised by our database functions as P0001, or
 returned by our API routes) are already meant for people and pass through
 unchanged.
*/

const GENERIC = "Something went wrong. Try again in a moment.";

/** Postgres / PostgREST error codes that carry jargon, and what to say instead. */
const BY_CODE: Record<string, string> = {
  "42501": "You don't have permission to do that here.",
  "23505": "That already exists.",
  "23503": "That no longer exists. Refresh and try again.",
  "23502": "Something required was missing. Try again.",
  "23514": "That isn't allowed.",
  "22001": "That's too long.",
  "22P02": "Something about that wasn't valid.",
  "22023": "Something about that wasn't valid.",
  "57014": "That took too long. Try again.",
  "53300": "Disband is very busy right now. Try again in a moment.",
  "53400": "Disband is very busy right now. Try again in a moment.",
  "08006": "Disband is very busy right now. Try again in a moment.",
  "40001": "Something changed at the same moment. Try again.",
  "40P01": "Something changed at the same moment. Try again.",
  PGRST116: "That couldn't be found.",
};

/** Technical wording, matched when no code came with it. */
const BY_TEXT: [RegExp, string][] = [
  // The database's wording only: a browser's "Permission denied" (microphone,
  // camera, notifications) means something else and passes through.
  [/row-level security|permission denied for (table|relation|function|schema|sequence|view)|insufficient privilege/i, BY_CODE["42501"]],
  [/duplicate key value/i, BY_CODE["23505"]],
  [/violates foreign key/i, BY_CODE["23503"]],
  [/null value in column|violates not-null/i, BY_CODE["23502"]],
  [/violates check constraint/i, BY_CODE["23514"]],
  [/value too long for type/i, BY_CODE["22001"]],
  [/invalid input syntax|invalid input value/i, BY_CODE["22P02"]],
  [/statement timeout|canceling statement/i, BY_CODE["57014"]],
  [/too many connections|remaining connection slots/i, BY_CODE["53300"]],
  [/failed to fetch|networkerror|load failed|network request failed|err_internet|err_network/i,
    "Can't reach Disband right now. Check your connection and try again."],
  [/(status|error|http)[ :]*50[234]\b|bad gateway|service unavailable|gateway time-?out/i, "Disband is restarting. Try again in a moment."],
  [/internal server error|(status|error|http)[ :]*500\b/i, GENERIC],
  [/<!doctype html|<html/i, GENERIC],
  [/^(typeerror|referenceerror|syntaxerror|rangeerror)\b/i, GENERIC],
  [/schema cache|(relation|column|function|type) "?[\w.]+"? does not exist|could not find the (table|function|column)/i, "That isn't available yet. Try again later."],
];

/**
 * A replacement for a technical database error, or null when the error is
 * one people should see as it is (our own messages, sign-in expiry, which the
 * client refreshes on its own).
 */
export function friendlyForDatabase(code: string | null | undefined, message: string | null | undefined): string | null {
  const c = code ?? "";
  if (c === "P0001") return null; // raised by our own functions, written for people
  if (/^PGRST30\d$/.test(c) || /jwt/i.test(message ?? "")) return null; // session expiry: handled by the refresh logic
  if (/^PGRST20\d$|^42P01$|^42703$|^42883$/.test(c)) return null; // a missing feature: callers detect these by code
  if (BY_CODE[c]) return BY_CODE[c];
  const text = message ?? "";
  for (const [pattern, friendly] of BY_TEXT) {
    if (pattern.test(text)) return friendly;
  }
  return null;
}

/**
 * Any error text, made fit to show: jargon becomes plain words, our own
 * messages pass through, and an empty one becomes `fallback`.
 */
export function friendlyMessage(raw: string | null | undefined, fallback = GENERIC): string {
  const text = (raw ?? "").trim();
  if (!text) return fallback;
  for (const [pattern, friendly] of BY_TEXT) {
    if (pattern.test(text)) return friendly;
  }
  // Leftover machine text: snake_case codes, stack traces, JSON.
  if (/^[a-z]+(_[a-z]+)+$/.test(text) || /\bat\s+\S+\s+\(|^\{.*\}$|\bundefined\b|\bnull\b is not/i.test(text)) return fallback;
  return text;
}
