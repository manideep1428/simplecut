export interface ChatPlugin {
	name: string;
	displayName: string;
	description: string;
}

export function mentionAt(text: string, cursor: number, plugins: ChatPlugin[] = []) {
	const match = /(?:^|\s)@([\w-]*(?: [\w-]+){0,4})$/.exec(text.slice(0, cursor));
	if (!match) return;
	const query = match[1];
	// Once a full mention is followed by a space, the next words are the prompt.
	const lower = query.toLowerCase();
	if (plugins.some(p => [p.name, p.displayName].some(name => lower.startsWith(name.toLowerCase() + " ")))) return;
	return { start: cursor - query.length - 1, end: cursor, query };
}

export function filterPlugins(plugins: ChatPlugin[], query: string) {
	const normalize = (value: string) => value.toLowerCase().replace(/[-_ ]+/g, " ");
	const search = normalize(query);
	return plugins.filter(p => normalize(p.displayName).includes(search) || normalize(p.name).includes(search))
		.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export function insertPlugin(text: string, match: NonNullable<ReturnType<typeof mentionAt>>, plugin: ChatPlugin) {
	const before = text.slice(0, match.start) + "@" + plugin.displayName + " ";
	return { text: before + text.slice(match.end).replace(/^ /, ""), cursor: before.length };
}
