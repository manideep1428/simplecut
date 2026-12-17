import { expect, test } from "bun:test";
import { filterPlugins, insertPlugin, mentionAt } from "../plugin-mentions";

const plugin = { name: "2d-animations", displayName: "2D Animations", description: "Vertical shorts" };

test("the picker searches plugin names at the caret, including names with spaces", () => {
	expect(mentionAt("@", 1)?.query).toBe("");
	expect(mentionAt("me@example.com", 14)).toBeUndefined();
	expect(mentionAt("@2D Animations ", 15)).toBeUndefined();
	expect(mentionAt("try @2D Ani", 11)?.query).toBe("2D Ani");
	expect(filterPlugins([plugin], "2d ani")).toEqual([plugin]);
	expect(filterPlugins([plugin], "2D-anim")).toEqual([plugin]);
	expect(filterPlugins([plugin], "other")).toEqual([]);
});

test("choosing a plugin preserves the rest of the draft and places the caret after the mention", () => {
	const text = "Use @2d on my audio";
	const result = insertPlugin(text, mentionAt(text, 7)!, plugin);
	expect(result.text).toBe("Use @2D Animations on my audio");
	expect(result.text.slice(result.cursor)).toBe("on my audio");
	expect(mentionAt(result.text, result.text.length, [plugin])).toBeUndefined();
	const next = result.text + " @";
	expect(mentionAt(next, next.length, [plugin])?.query).toBe("");
});
