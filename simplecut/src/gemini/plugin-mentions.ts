export interface ChatPlugin {
	name: string;
	displayName: string;
	description: string;
}

export interface StyleMention extends ChatPlugin {
	skillId: string;
}

export const learnStylePlugin: ChatPlugin = {
	name: "learn-style",
	displayName: "learn-style",
	description: "Learn an editing style from a reference video",
};

// Keep installed plugin names reserved even before the picker loads its list.
export const pluginSummaries: Record<string, string> = {
	"2d-animations": "Turn a voiceover into a vertical cartoon",
	"audio-mix": "Fade audio or lower music under speech",
	"clip-motion": "Add zooms and emphasis to clips",
	"html-motion": "Create animated layers in Studio",
	"social-video": "Format vertical videos for social media",
	"story-animation": "Illustrate a voiceover in landscape",
	"video-effects": "Apply face-tracking effects",
};
const builtInLabels = Object.keys(pluginSummaries).map(name => name.replaceAll("-", " "));

type SavedStyle = {
	skillId: string;
	name: string;
	description: string;
	createdAt: number;
	triggers?: readonly string[];
};

function styleSlug(name: string) {
	return name.normalize("NFKC").toLowerCase()
		.replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
		.replace(/^-|-$/g, "") || "my-style";
}

function availableHandle(name: string, used: Set<string>) {
	const base = styleSlug(name);
	let handle = base;
	for (let suffix = 2; used.has(handle); suffix++) handle = base + "-" + suffix;
	return handle;
}

function reservedHandles() {
	return new Set([...Object.keys(pluginSummaries), learnStylePlugin.name]);
}

export function nextStyleHandle(name: string, existing: readonly StyleMention[]) {
	const used = reservedHandles();
	for (const style of existing) used.add(style.name);
	return availableHandle(name, used);
}

// New styles keep their assigned @handle in their first trigger. Derive
// handles for older styles in creation order, independent of active state.
export function savedStyleMentions(skills: readonly SavedStyle[]): StyleMention[] {
	const used = reservedHandles();
	const ordered = [...skills].sort((a, b) =>
		a.createdAt - b.createdAt || a.skillId.localeCompare(b.skillId));
	const handles = new Map<string, string>();
	for (const skill of ordered) {
		const first = skill.triggers?.[0];
		if (!first?.startsWith("@")) continue;
		const handle = styleSlug(first.slice(1));
		if (first !== "@" + handle || used.has(handle)) continue;
		handles.set(skill.skillId, handle);
		used.add(handle);
	}
	return ordered.map((skill) => {
		const name = handles.get(skill.skillId) ?? availableHandle(skill.name, used);
		used.add(name);
		return { skillId: skill.skillId, name, displayName: name, description: skill.description };
	});
}

// Consume the entire handle so @my-style-2 never selects @my-style.
// A trailing period is punctuation, but @my-style.example is not a mention.
const styleToken = /(^|[\s([{"'“‘])@([\p{L}\p{M}\p{N}_-]+)(?=$|[\s,;:!?)\]}'"”’…]|\.(?![\p{L}\p{M}\p{N}_-]))/gu;

export function mentionedStyles(text: string, styles: readonly StyleMention[]) {
	const byName = new Map(styles.map(style => [style.name, style]));
	const selected = new Set<StyleMention>();
	for (const match of text.matchAll(styleToken)) {
		const [, prefix, handle] = match;
		const style = byName.get(handle.normalize("NFKC").toLowerCase());
		if (!style) continue;
		// The plugin picker inserts display names such as @Video Effects.
		// Do not accidentally apply a saved style called @video as well.
		const rest = text.slice(match.index + prefix.length + 1).toLowerCase();
		if (builtInLabels.some(label => rest.startsWith(label) &&
			(!rest[label.length] || /[\s,.:;!?]/.test(rest[label.length])))) continue;
		selected.add(style);
	}
	return [...selected];
}

export function hasLearnStyleMention(text: string) {
	for (const [, , handle] of text.matchAll(styleToken)) {
		if (handle.toLowerCase() === learnStylePlugin.name) return true;
	}
	return false;
}

export function removeLearnStyleMention(text: string) {
	const cleaned = text.replace(styleToken, (token, prefix: string, handle: string) => {
		if (handle.toLowerCase() !== learnStylePlugin.name) return token;
		return prefix === " " ? "" : prefix;
	}).trim();
	return /^\s*@learn-style[.,;:!?]/i.test(text) ? cleaned.replace(/^[.,;:!?]+\s*/, "") : cleaned;
}

export function mentionAt(text: string, cursor: number, plugins: readonly ChatPlugin[] = []) {
	const match = /(?:^|\s)@([\p{L}\p{M}\p{N}_-]*(?: [\p{L}\p{M}\p{N}_-]+){0,4})$/u.exec(text.slice(0, cursor));
	if (!match) return;
	const query = match[1];
	// Once a full mention is followed by a space, the next words are the prompt.
	const lower = query.toLowerCase();
	if (!builtInLabels.some(label => label.startsWith(lower)) &&
		plugins.some(p => [p.name, p.displayName].some(name => lower.startsWith(name.toLowerCase() + " ")))) return;
	return { start: cursor - query.length - 1, end: cursor, query };
}

export function filterPlugins<T extends ChatPlugin>(plugins: readonly T[], query: string) {
	const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[-_ ]+/g, " ");
	const search = normalize(query);
	return plugins.filter(p => normalize(p.displayName).includes(search) || normalize(p.name).includes(search))
		.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export function insertPlugin(text: string, match: NonNullable<ReturnType<typeof mentionAt>>, plugin: ChatPlugin) {
	const before = text.slice(0, match.start) + "@" + plugin.displayName + " ";
	return { text: before + text.slice(match.end).replace(/^ /, ""), cursor: before.length };
}
