import { describe, expect, test } from "bun:test";
import {
	buildEditorHref,
	buildEditorUrlWithMode,
	canAccessDashboard,
	isValidWorkspaceMode,
	resolveEditorActiveMode,
	resolveLaunchMode,
} from "../workspace-navigation";

describe("Workspace Auth Gate & Mode Navigation", () => {
	test("allows dashboard browsing only when userId is present", () => {
		expect(canAccessDashboard({ userId: undefined })).toBe(false);
		expect(canAccessDashboard({ userId: null })).toBe(false);
		expect(canAccessDashboard({ userId: "" })).toBe(false);
		expect(canAccessDashboard({ userId: "   " })).toBe(false);
		expect(canAccessDashboard({ userId: "user_01WORKOS" })).toBe(true);
	});

	test("resolves first-selected Agent Mode (chat) and Studio Mode (studio) reliably", () => {
		expect(isValidWorkspaceMode("chat")).toBe(true);
		expect(isValidWorkspaceMode("studio")).toBe(true);
		expect(isValidWorkspaceMode("unknown")).toBe(false);

		expect(resolveLaunchMode("studio", "chat")).toBe("studio");
		expect(resolveLaunchMode("chat", "studio")).toBe("chat");
		expect(resolveLaunchMode(null, "studio")).toBe("studio");
		expect(resolveLaunchMode("invalid", "chat")).toBe("chat");
	});

	test("builds editor URLs carrying selected mode query parameter", () => {
		expect(buildEditorHref({ projectId: "proj_1", mode: "chat" })).toBe(
			"/editor/proj_1?mode=chat",
		);
		expect(buildEditorHref({ projectId: "proj_1", mode: "studio" })).toBe(
			"/editor/proj_1?mode=studio",
		);
	});

	test("honors live Agent/Studio tab switches even if URL query initially held another mode", () => {
		// Before initial mount sync: URL ?mode=studio wins to avoid flash
		expect(
			resolveEditorActiveMode({
				hasSyncedInitialUrl: false,
				requestedMode: "studio",
				storeMode: "chat",
			}),
		).toBe("studio");

		// After initial sync: live store switches must win even if requestedMode still reads stale ?mode=chat
		expect(
			resolveEditorActiveMode({
				hasSyncedInitialUrl: true,
				requestedMode: "chat",
				storeMode: "studio",
			}),
		).toBe("studio");
		expect(
			resolveEditorActiveMode({
				hasSyncedInitialUrl: true,
				requestedMode: "studio",
				storeMode: "chat",
			}),
		).toBe("chat");

		expect(
			buildEditorUrlWithMode({
				currentHref: "http://localhost:3000/editor/proj_1?mode=chat&panel=1#top",
				mode: "studio",
			}),
		).toBe("/editor/proj_1?mode=studio&panel=1#top");
	});
});
