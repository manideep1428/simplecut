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

export function buildEditorHref({
	projectId,
	mode,
}: {
	projectId: string;
	mode: WorkspaceMode;
}): string {
	return `/editor/${encodeURIComponent(projectId)}?mode=${mode}`;
}

export function canAccessDashboard({
	userId,
}: {
	userId: string | null | undefined;
}): boolean {
	return Boolean(userId && userId.trim().length > 0);
}
