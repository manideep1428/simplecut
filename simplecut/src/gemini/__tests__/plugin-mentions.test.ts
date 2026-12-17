import { expect, test } from "bun:test";
import {
	filterPlugins,
	hasLearnStyleMention,
	insertPlugin,
	learnStylePlugin,
	mentionAt,
	mentionedStyles,
	nextStyleHandle,
	removeLearnStyleMention,
	savedStyleMentions,
} from "../plugin-mentions";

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

const skill = (name: string, createdAt: number, triggers: string[] = []) => ({
	name, createdAt, triggers, description: "Short cuts", skillId: "s" + createdAt,
});

test("saved style handles stay distinct from plugins, each other and the learn command", () => {
	const saved = [
		skill("My Style", 1), skill("MY STYLE", 2), skill("2D Animations", 3),
		skill("@learn-style", 4), skill("Video effects", 5), skill("🎥", 6),
	];
	const styles = savedStyleMentions(saved);
	expect(styles.map(p => p.name)).toEqual([
		"my-style", "my-style-2", "2d-animations-2", "learn-style-2", "video-effects-2", "my-style-3",
	]);
	expect(savedStyleMentions([...saved].reverse())).toEqual(styles);
	expect(nextStyleHandle("My Style", styles)).toBe("my-style-4");
	expect(nextStyleHandle("  @Podcast_ Shorts  ", styles)).toBe("podcast-shorts");
	expect(mentionedStyles("Try @video-effects or @2D Animations", styles)).toEqual([]);
});

test("the first trigger pins the saved style handle through renames and deletions", () => {
	const pinned = skill("Renamed", 2, ["@my-style-2", "podcast"]);
	expect(savedStyleMentions([pinned])[0].name).toBe("my-style-2");
	const styles = savedStyleMentions([
		skill("My Style 2", 1), pinned, skill("Summer", 3, ["@learn-style"]),
	]);
	expect(styles.map(style => style.name)).toEqual(["my-style-2-2", "my-style-2", "summer"]);
});

test("a plugin's multiword label is not a mention of a shorter style handle", () => {
	const styles = savedStyleMentions([skill("Video", 1), skill("2D", 2)]);
	expect(mentionedStyles("Try @2D Animations and @Video Effects.", styles)).toEqual([]);
	expect(mentionedStyles("Try @video on this and @2D for that.", styles)).toEqual(styles);
	expect(mentionAt("Try @2D Ani", 11, [...styles, plugin])?.query).toBe("2D Ani");
});

test("only complete, explicit style mentions count, in message order without duplicates", () => {
	const styles = savedStyleMentions([skill("My style", 1), skill("My style", 2)]);
	expect(mentionedStyles("Use @MY-STYLE-2, then (@My-Style). @my-style-2!", styles))
		.toEqual([styles[1], styles[0]]);
	for (const text of [
		"name@my-style", "name@my-style.com", "@my-style.com", "@my-style-guide",
		"@my-style_2", "@my-style2", "@my-styleé", "my style", "https://host/@my-style",
	]) {
		expect(mentionedStyles(text, styles)).toEqual([]);
	}
	expect(mentionedStyles("Use @my-style.", styles)).toEqual([styles[0]]);
});

test("saved styles support Unicode handles, searching by words, and insertion at the caret", () => {
	const styles = savedStyleMentions([skill("तेज़ कट", 1), skill("Podcast Shorts", 2)]);
	expect(styles[0].name).toBe("तेज़-कट");
	const text = "Use @तेज़";
	const match = mentionAt(text, text.length, styles)!;
	expect(filterPlugins(styles, match.query)).toEqual([styles[0]]);
	const inserted = insertPlugin(text, match, styles[0]);
	expect(inserted.text).toBe("Use @तेज़-कट ");
	expect(mentionedStyles(inserted.text, styles)).toEqual([styles[0]]);
	expect(filterPlugins(styles, "podcast sho")).toEqual([styles[1]]);
	expect(mentionAt("@podcast-shorts more", 20, styles)).toBeUndefined();
});

test("the learn command can be removed without consuming other mentions or email addresses", () => {
	expect(hasLearnStyleMention("Try @LEARN-STYLE now")).toBe(true);
	expect(removeLearnStyleMention("Try @learn-style then @my-style")).toBe("Try then @my-style");
	expect(removeLearnStyleMention("@learn-style")).toBe("");
	expect(removeLearnStyleMention("@learn-style: match pacing")).toBe("match pacing");
	expect(removeLearnStyleMention("@learn-style @learn-style use @my-style")).toBe("use @my-style");
	for (const draft of ["mail@learn-style.com", "@learn-style-2", "@learn-style.txt", "@learn-styleX"]) {
		expect(hasLearnStyleMention(draft)).toBe(false);
		expect(removeLearnStyleMention(draft)).toBe(draft);
	}
	expect(insertPlugin("@learn", mentionAt("@learn", 6)!, learnStylePlugin).text).toBe("@learn-style ");
});
