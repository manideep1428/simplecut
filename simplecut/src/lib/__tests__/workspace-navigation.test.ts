import { describe, expect, test } from "bun:test";
import {
	buildEditorHref,
	canAccessDashboard,
	isValidWorkspaceMode,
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
});
