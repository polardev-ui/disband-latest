import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PRONOUNS_MAX, shownPronouns } from "../../src/lib/pronouns.ts";

test("pronouns are shown at most 40 characters long", () => {
  assert.equal(PRONOUNS_MAX, 40);
  const flood = "x ".repeat(1242);
  assert.equal(shownPronouns(flood).length <= 40, true);
  assert.equal(shownPronouns("  they/them  "), "they/them");
  assert.equal(shownPronouns("   "), null);
  assert.equal(shownPronouns(null), null);
  // Emoji count as one character each, as the database counts them.
  assert.equal(Array.from(shownPronouns("🏳️‍🌈".repeat(30))).length <= 40, true);
});

test("the database refuses long pronouns and status notes", async () => {
  const sql = await readFile(new URL("../../supabase/migrations/0296_profile_pronouns_limit.sql", import.meta.url), "utf8");
  assert.match(sql, /profiles_pronouns_length[\s\S]*char_length\(pronouns\) <= 40/);
  assert.match(sql, /profiles_status_note_length[\s\S]*char_length\(status_note\) <= 128/);
  assert.match(sql, /update public\.profiles[\s\S]*left\(btrim\(pronouns\), 40\)/);
});

test("every profile card cuts pronouns to the limit", async () => {
  for (const file of [
    "src/components/discord/DmProfileRail.tsx",
    "src/components/discord/UserProfilePopout.tsx",
    "src/components/modals/UserProfileModal.tsx",
    "src/components/discord/FriendsPanel.tsx",
    "src/components/discord/settings/ProfilePreview.tsx",
    "src/components/modals/AccountViewerModal.tsx",
  ]) {
    const source = await readFile(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.match(source, /shownPronouns\(/, `${file} should show pronouns through shownPronouns`);
    assert.doesNotMatch(source, /\{(friend|p|profile)\.pronouns(\.trim\(\))?\}/, `${file} prints raw pronouns`);
  }
});
