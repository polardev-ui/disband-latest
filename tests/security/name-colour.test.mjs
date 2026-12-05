import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { nameColorStyle } from "../../src/lib/profileColor.ts";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("a solid or gradient name colour comes through", () => {
  assert.deepEqual(nameColorStyle({ name_color: "#FF0000" }), { color: "#ff0000" });
  const grad = nameColorStyle({ name_color: "#ff0000", name_color_2: "#0000ff", name_gradient_dir: "90deg" });
  assert.equal(grad.backgroundImage, "linear-gradient(90deg, #ff0000, #0000ff)");
  assert.equal(grad.color, "transparent");
  // A gradient end alone starts from white, as Settings saves it.
  assert.equal(nameColorStyle({ name_color_2: "#0000ff" }).backgroundImage, "linear-gradient(135deg, #ffffff, #0000ff)");
  assert.equal(nameColorStyle({}), undefined);
  assert.equal(nameColorStyle(null), undefined);
});

test("nothing but hex colours and the offered directions reaches the CSS", () => {
  const sneaky = nameColorStyle({
    name_color: "#ff0000",
    name_color_2: "#0000ff",
    name_gradient_dir: "90deg, red, red), url(https://example.com/track.png",
  });
  assert.equal(sneaky.backgroundImage, "linear-gradient(135deg, #ff0000, #0000ff)");
  assert.equal(nameColorStyle({ name_color: "red; background: url(https://example.com/x)" }), undefined);
  assert.deepEqual(nameColorStyle({ name_color: "#ff0000", name_color_2: "#00f), url(x" }), { color: "#ff0000" });
});

test("every web name uses the checked style, and Settings no longer needs Aero", async () => {
  for (const file of [
    "src/components/ui/DisplayName.tsx",
    "src/components/discord/UserProfilePopout.tsx",
    "src/components/discord/UserPanelPopup.tsx",
    "src/components/discord/MemberList.tsx",
    "src/components/discord/ChatMessage.tsx",
  ]) {
    const source = await read(file);
    assert.match(source, /nameColorStyle\(/, `${file} should use nameColorStyle`);
    assert.doesNotMatch(source, /linear-gradient\([^)]*name_colou?r/, `${file} builds a gradient from raw name colours`);
  }
  const settings = await read("src/components/discord/SettingsModal.tsx");
  assert.doesNotMatch(settings, /name_color(_2)?: subPlan === "aero"/);
  assert.doesNotMatch(settings, /Upgrade to Aero to customize your name colour/);
});

test("the database only takes real colours and directions", async () => {
  const sql = await read("supabase/migrations/0297_name_colour_for_everyone.sql");
  assert.match(sql, /profiles_name_color_format[\s\S]*\^#\[0-9a-fA-F\]\{6\}\$/);
  assert.match(sql, /profiles_name_color_2_format/);
  assert.match(sql, /profiles_name_gradient_dir_format[\s\S]*'315deg'/);
});
