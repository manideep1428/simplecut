import type { WorkspaceMode } from "@/editor/workspace-store";

export function isValidWorkspaceMode(value: string | null | undefined): value is WorkspaceMode {
	return value === "chat" || value === "studio";
}

export function resolveLaunchMode(
	requestedMode: string | null | undefined,
	fallbackMode: WorkspaceMode = "chat",
): WorkspaceMode {
	if (isValidWorkspaceMode(requestedMode)) {
		return requestedMode;
	}
	return fallbackMode;
}

export function resolveEditorActiveMode({
	hasSyncedInitialUrl,
	requestedMode,
	storeMode,
}: {
	hasSyncedInitialUrl: boolean;
	requestedMode: string | null | undefined;
	storeMode: WorkspaceMode;
}): WorkspaceMode {
	if (!hasSyncedInitialUrl && isValidWorkspaceMode(requestedMode)) {
		return requestedMode;
	}
	return storeMode;
}

export function buildEditorHref({
	projectId,
	mode,
}: {
	projectId: string;
	mode: WorkspaceMode;
}): string {
	return `/editor/${encodeURIComponent(projectId)}?mode=${mode}`;
}

export function buildEditorUrlWithMode({
	currentHref,
	mode,
}: {
	currentHref: string;
	mode: WorkspaceMode;
}): string {
	const url = new URL(currentHref, "http://localhost");
	url.searchParams.set("mode", mode);
	return `${url.pathname}${url.search}${url.hash}`;
}

export function syncEditorModeInBrowserUrl(mode: WorkspaceMode): void {
	if (typeof window === "undefined") return;
	if (!window.location.pathname.startsWith("/editor/")) return;
	const currentUrl = new URL(window.location.href);
	if (currentUrl.searchParams.get("mode") === mode) return;
	const nextRelativeUrl = buildEditorUrlWithMode({
		currentHref: window.location.href,
		mode,
	});
	window.history.replaceState(window.history.state, "", nextRelativeUrl);
}

export function canAccessDashboard({
	userId,
}: {
	userId: string | null | undefined;
}): boolean {
	return Boolean(userId && userId.trim().length > 0);
}
