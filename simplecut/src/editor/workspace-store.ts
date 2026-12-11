import { create } from "zustand";
import { persist } from "zustand/middleware";
import { syncEditorModeInBrowserUrl } from "@/lib/workspace-navigation";

export type WorkspaceMode = "chat" | "studio";

interface WorkspaceState {
	workspaceMode: WorkspaceMode;
	isChatPreviewOpen: boolean;
	setWorkspaceMode: (mode: WorkspaceMode) => void;
	syncModeFromUrl: (mode: WorkspaceMode) => void;
	openStudio: () => void;
	openChat: () => void;
	setChatPreviewOpen: (open: boolean) => void;
	toggleChatPreview: () => void;
	openChatPreview: () => void;
}

export const useWorkspaceStore = create<WorkspaceState>()(
	persist(
		(set) => ({
			workspaceMode: "chat",
			isChatPreviewOpen: false,
			setWorkspaceMode: (workspaceMode) => {
				syncEditorModeInBrowserUrl(workspaceMode);
				set({ workspaceMode });
			},
			syncModeFromUrl: (workspaceMode) => set({ workspaceMode }),
			openStudio: () => {
				syncEditorModeInBrowserUrl("studio");
				set({ workspaceMode: "studio" });
			},
			openChat: () => {
				syncEditorModeInBrowserUrl("chat");
				set({ workspaceMode: "chat" });
			},
			setChatPreviewOpen: (isChatPreviewOpen) => set({ isChatPreviewOpen }),
			toggleChatPreview: () =>
				set((state) => ({ isChatPreviewOpen: !state.isChatPreviewOpen })),
			openChatPreview: () => set({ isChatPreviewOpen: true }),
		}),
		{
			name: "simplecut-workspace-mode",
			partialize: (state) => ({
				workspaceMode: state.workspaceMode,
			}),
		},
	),
);
