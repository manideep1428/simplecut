"use client";

import { useParams, useSearchParams } from "next/navigation";
import { RequireAuthGate } from "@/components/auth/require-auth-gate";
import { RequireOnboardingGate } from "@/components/onboarding/require-onboarding-gate";
import {
	isValidWorkspaceMode,
	resolveEditorActiveMode,
	syncEditorModeInBrowserUrl,
} from "@/lib/workspace-navigation";
import {
	ResizablePanelGroup,
	ResizablePanel,
	ResizableHandle,
} from "@/components/ui/resizable";
import { AssetsPanel } from "@/components/editor/panels/assets";
import { PropertiesPanel } from "@/components/editor/panels/properties";
import { Timeline } from "@/timeline/components";
import { PreviewPanel } from "@/preview/components";
import { EditorHeader } from "@/components/editor/editor-header";
import { EditorProvider } from "@/components/providers/editor-provider";
import { MigrationDialog } from "@/project/components/migration-dialog";
import { usePanelStore } from "@/editor/panel-store";
import { usePasteMedia } from "@/media/use-paste-media";
import { MobileGate } from "@/components/editor/mobile-gate";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { useWorkspaceStore, type WorkspaceMode } from "@/editor/workspace-store";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/editor-ui/button";
import {
	createPreviewOverlayControl,
	isPreviewOverlayVisible,
	mergePreviewOverlaySources,
} from "@/preview/overlays";
import { usePreviewStore } from "@/preview/preview-store";
import { getGuidePreviewOverlaySource } from "@/guides";
import {
	bookmarkNotesPreviewOverlay,
	getBookmarkPreviewOverlaySource,
} from "@/timeline/bookmarks/index";
import { SidebarInset } from "@/components/ui/sidebar";
import {
	GeminiChatProvider,
	GeminiChatSidebar,
} from "@/gemini/components/gemini-chat-sidebar";
import { AgentChatWorkspace } from "@/gemini/components/agent-chat-workspace";

export default function Editor() {
	return (
		<Suspense
			fallback={
				<div className="bg-background flex h-screen items-center justify-center text-sm text-muted-foreground">
					Loading workspace...
				</div>
			}
		>
			<EditorPageContent />
		</Suspense>
	);
}

function EditorPageContent() {
	const params = useParams();
	const searchParams = useSearchParams();
	const projectId = params.project_id as string;
	const workspaceMode = useWorkspaceStore((state) => state.workspaceMode);
	const setWorkspaceMode = useWorkspaceStore((state) => state.setWorkspaceMode);
	const syncModeFromUrl = useWorkspaceStore((state) => state.syncModeFromUrl);
	const requestedMode = searchParams.get("mode");
	const [hasSyncedInitialUrl, setHasSyncedInitialUrl] = useState(false);
	const lastHandledRouteKeyRef = useRef<string | null>(null);

	useEffect(() => {
		const liveUrlMode =
			typeof window !== "undefined"
				? new URLSearchParams(window.location.search).get("mode")
				: requestedMode;

		// Ignore stale async useSearchParams updates that lag behind window.location.search after tab switches
		if (requestedMode !== liveUrlMode) {
			setHasSyncedInitialUrl(true);
			return;
		}

		if (isValidWorkspaceMode(requestedMode)) {
			const routeKey = `${projectId}:${requestedMode}`;
			const currentStoreMode = useWorkspaceStore.getState().workspaceMode;
			if (
				lastHandledRouteKeyRef.current !== routeKey &&
				requestedMode !== currentStoreMode
			) {
				syncModeFromUrl(requestedMode);
			}
			lastHandledRouteKeyRef.current = routeKey;
		} else {
			syncEditorModeInBrowserUrl(useWorkspaceStore.getState().workspaceMode);
		}

		setHasSyncedInitialUrl(true);
	}, [projectId, requestedMode, syncModeFromUrl]);

	const activeMode = resolveEditorActiveMode({
		hasSyncedInitialUrl,
		requestedMode,
		storeMode: workspaceMode,
	});

	const handleModeSwitch = (nextMode: WorkspaceMode) => {
		lastHandledRouteKeyRef.current = `${projectId}:${nextMode}`;
		setHasSyncedInitialUrl(true);
		setWorkspaceMode(nextMode);
	};

	return (
		<RequireAuthGate
			title="Editor access requires sign in"
			description="Sign in with WorkOS to open this project, access its timeline, and manage its Bunny cloud media."
		>
			<RequireOnboardingGate>
				<MobileGate>
				<EditorProvider projectId={projectId}>
					<GeminiChatProvider>
						{activeMode === "chat" ? (
							<div
								data-testid="agent-workspace-shell"
								className="bg-background flex h-screen min-h-0 w-full flex-1 flex-col overflow-hidden"
							>
								<DegradedRendererBanner />
								<EditorHeader
									activeMode={activeMode}
									onModeChange={handleModeSwitch}
								/>
								<AgentChatWorkspace projectId={projectId} />
								<MigrationDialog />
							</div>
						) : (
							<>
								<SidebarInset
									data-testid="studio-workspace-shell"
									className="min-w-0 overflow-hidden"
								>
									<div className="bg-background flex min-h-0 w-full flex-1 flex-col overflow-hidden">
										<DegradedRendererBanner />
										<EditorHeader
											activeMode={activeMode}
											onModeChange={handleModeSwitch}
										/>
										<div className="min-h-0 min-w-0 flex-1">
											<EditorLayout />
										</div>
										<MigrationDialog />
									</div>
								</SidebarInset>
								<GeminiChatSidebar projectId={projectId} />
							</>
						)}
					</GeminiChatProvider>
				</EditorProvider>
			</MobileGate>
		</RequireOnboardingGate>
	</RequireAuthGate>
	);
}

function DegradedRendererBanner() {
	const isDegraded = useEditor((e) => e.renderer.isDegraded);
	const [dismissed, setDismissed] = useState(false);
	if (!isDegraded || dismissed) return null;

	return (
		<div className="bg-accent border-b h-9 flex items-center justify-center gap-2 text-xs text-muted-foreground">
			<span>For the best experience, open Simple Cut in Chrome.</span>
			<Button
				variant="text"
				size="icon"
				className="p-0 w-auto [&_svg]:size-3.5"
				onClick={() => setDismissed(true)}
				aria-label="Dismiss"
			>
				<HugeiconsIcon icon={Cancel01Icon} />
			</Button>
		</div>
	);
}

function EditorLayout() {
	usePasteMedia();
	const { panels, setPanels } = usePanelStore();
	const activeScene = useEditor((editor) =>
		editor.scenes.getActiveSceneOrNull(),
	);
	const currentTime = useEditor((editor) => editor.playback.getCurrentTime());
	const activeGuide = usePreviewStore((state) => state.activeGuide);
	const overlays = usePreviewStore((state) => state.overlays);
	const setOverlayVisibility = usePreviewStore(
		(state) => state.setOverlayVisibility,
	);
	const showBookmarkNotes = isPreviewOverlayVisible({
		overlay: bookmarkNotesPreviewOverlay,
		overlays,
	});

	const overlaySource = useMemo(
		() =>
			mergePreviewOverlaySources({
				sources: [
					getGuidePreviewOverlaySource({
						guideId: activeGuide,
					}),
					activeScene
						? getBookmarkPreviewOverlaySource({
								bookmarks: activeScene.bookmarks,
								time: currentTime,
								isVisible: showBookmarkNotes,
							})
						: {
								definitions: [bookmarkNotesPreviewOverlay],
								instances: [],
							},
				],
			}),
		[activeGuide, activeScene, currentTime, showBookmarkNotes],
	);

	const overlayControls = useMemo(
		() =>
			overlaySource.definitions.map((overlay) =>
				createPreviewOverlayControl({ overlay, overlays }),
			),
		[overlaySource.definitions, overlays],
	);

	return (
		<ResizablePanelGroup
			orientation="vertical"
			className="size-full gap-[0.18rem]"
			onLayoutChanged={(layout) => {
				setPanels({
					mainContent: layout.mainContent ?? panels.mainContent,
					timeline: layout.timeline ?? panels.timeline,
				});
			}}
		>
			<ResizablePanel
				id="mainContent"
				defaultSize={`${panels.mainContent}%`}
				minSize="30%"
				maxSize="85%"
				className="min-h-0"
				style={{ overflow: "hidden" }}
			>
				<ResizablePanelGroup
					orientation="horizontal"
					className="size-full gap-[0.19rem] px-3"
					onLayoutChanged={(layout) => {
						setPanels({
							tools: layout.tools ?? panels.tools,
							preview: layout.preview ?? panels.preview,
							properties: layout.properties ?? panels.properties,
						});
					}}
				>
					<ResizablePanel
						id="tools"
						defaultSize={`${panels.tools}%`}
						minSize="15%"
						maxSize="40%"
						className="min-w-0"
						style={{ overflow: "hidden" }}
					>
						<AssetsPanel />
					</ResizablePanel>

					<ResizableHandle className={EDITOR_HANDLE_CLASS} />

					<ResizablePanel
						id="preview"
						defaultSize={`${panels.preview}%`}
						minSize="30%"
						className="min-h-0 min-w-0 flex-1"
						style={{ overflow: "hidden" }}
					>
						<PreviewPanel
							overlayControls={overlayControls}
							overlayInstances={overlaySource.instances}
							onOverlayVisibilityChange={setOverlayVisibility}
						/>
					</ResizablePanel>

					<ResizableHandle className={EDITOR_HANDLE_CLASS} />

					<ResizablePanel
						id="properties"
						defaultSize={`${panels.properties}%`}
						minSize="15%"
						maxSize="40%"
						className="min-w-0"
						style={{ overflow: "hidden" }}
					>
						<PropertiesPanel />
					</ResizablePanel>
				</ResizablePanelGroup>
			</ResizablePanel>

			<ResizableHandle className={EDITOR_HANDLE_CLASS} />

			<ResizablePanel
				id="timeline"
				defaultSize={`${panels.timeline}%`}
				minSize="15%"
				maxSize="70%"
				className="min-h-0 px-3 pb-3"
				style={{ overflow: "hidden" }}
			>
				<Timeline />
			</ResizablePanel>
		</ResizablePanelGroup>
	);
}

// The editor separates panels with gaps, so the drag handle stays invisible
// until focused (keyboard resizing still shows the focus ring).
const EDITOR_HANDLE_CLASS = "bg-transparent";
