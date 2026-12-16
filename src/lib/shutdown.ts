/**
 * When Disband closes: midnight US Eastern as Friday 18 December 2026 begins.
 * From then on every request ends up at the announcement on `/`. The switch is
 * the clock, so the code can ship early and nothing has to be deployed at
 * midnight. Set to null to keep the site open, or reopen it.
 */
export const SHUTS_DOWN_AT: string | null = "2026-12-18T00:00:00-05:00";

export function isShutDown(now = Date.now()): boolean {
  return SHUTS_DOWN_AT !== null && now >= Date.parse(SHUTS_DOWN_AT);
}
