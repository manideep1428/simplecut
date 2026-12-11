import { beforeEach, describe, expect, it } from "bun:test";
import { useWorkspaceStore } from "../workspace-store";

describe("Dual-mode workspace store (Agent Chat <-> Open in Studio)", () => {
	beforeEach(() => {
		useWorkspaceStore.setState({
			workspaceMode: "chat",
			isChatPreviewOpen: false,
		});
	});

	it("starts in Agent Chat mode with Video Preview drawer closed", () => {
		const state = useWorkspaceStore.getState();
		expect(state.workspaceMode).toBe("chat");
		expect(state.isChatPreviewOpen).toBe(false);
	});

	it("opens and toggles the Video-Only Preview drawer without leaving chat mode", () => {
		useWorkspaceStore.getState().openChatPreview();
		expect(useWorkspaceStore.getState().workspaceMode).toBe("chat");
		expect(useWorkspaceStore.getState().isChatPreviewOpen).toBe(true);

		useWorkspaceStore.getState().toggleChatPreview();
		expect(useWorkspaceStore.getState().isChatPreviewOpen).toBe(false);

		useWorkspaceStore.getState().setChatPreviewOpen(true);
		expect(useWorkspaceStore.getState().isChatPreviewOpen).toBe(true);
	});

	it("switches between Agent Chat and Open in Studio instantaneously", () => {
		useWorkspaceStore.getState().openStudio();
		expect(useWorkspaceStore.getState().workspaceMode).toBe("studio");

		useWorkspaceStore.getState().openChat();
		expect(useWorkspaceStore.getState().workspaceMode).toBe("chat");

		useWorkspaceStore.getState().setWorkspaceMode("studio");
		expect(useWorkspaceStore.getState().workspaceMode).toBe("studio");

		useWorkspaceStore.getState().syncModeFromUrl("chat");
		expect(useWorkspaceStore.getState().workspaceMode).toBe("chat");
	});
});
