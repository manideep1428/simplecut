"use client";

import { Button } from "@/components/editor-ui/button";
import { useRef, useState } from "react";
import Link from "next/link";
import { Settings } from "lucide-react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/editor-ui/dropdown-menu";
import { RenameProjectDialog } from "@/project/components/rename-project-dialog";
import { DeleteProjectDialog } from "@/project/components/delete-project-dialog";
import { useRouter } from "next/navigation";
import { ExportButton } from "./export-button";
import { ThemeToggle } from "../theme-toggle";
import { UserAccountMenu } from "@/components/auth/user-account-menu";
import { SimpleCutLogo } from "@/components/simple-cut-logo";
import { toast } from "sonner";
import { useEditor } from "@/editor/use-editor";
import {
	CommandIcon,
	GoogleGeminiIcon,
	LayoutTopIcon,
	Logout05Icon,
	MessageAdd01Icon,
	ViewIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ShortcutsDialog } from "@/actions/components/shortcuts-dialog";
import { GeminiChatTrigger } from "@/gemini/components/gemini-chat-trigger";
import { GeminiContextMeter } from "@/gemini/components/gemini-context-meter";
import { GeminiIconAction } from "@/gemini/components/gemini-icon-action";
import { startNewChat } from "@/gemini/chat-actions";
import { useGeminiChatStore } from "@/gemini/chat-store";
import { useWorkspaceStore, type WorkspaceMode } from "@/editor/workspace-store";
import { cn } from "@/utils/ui";

export function EditorHeader({
	activeMode,
	onModeChange,
}: {
	activeMode?: WorkspaceMode;
	onModeChange?: (mode: WorkspaceMode) => void;
} = {}) {
	const storeMode = useWorkspaceStore((state) => state.workspaceMode);
	const workspaceMode = activeMode ?? storeMode;
	const setWorkspaceMode = useWorkspaceStore((state) => state.setWorkspaceMode);
	const handleSelectMode = (mode: WorkspaceMode) => {
		if (onModeChange) {
			onModeChange(mode);
		} else {
			setWorkspaceMode(mode);
		}
	};
	const isChatPreviewOpen = useWorkspaceStore((state) => state.isChatPreviewOpen);
	const toggleChatPreview = useWorkspaceStore((state) => state.toggleChatPreview);
	const editor = useEditor();
	const activeProjectId = editor.project.getActiveOrNull()?.metadata.id ?? "";
	const hasConversation = useGeminiChatStore(
		(state) => state.messages.length > 0 || state.draftAttachments.length > 0,
	);

	return (
		<header
			className={cn(
				"bg-background/90 backdrop-blur-md flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-border/50 px-4",
				workspaceMode === "chat" ? "h-13" : "h-[3.4rem] px-3 pt-0.5",
			)}
		>
			<div className="flex min-w-0 flex-1 items-center gap-1.5">
				<ProjectDropdown />
				<EditableProjectName />
				{workspaceMode === "chat" && (
					<GeminiIconAction
						label="New chat"
						disabled={!hasConversation}
						onClick={() => startNewChat({ projectId: activeProjectId })}
					>
						<HugeiconsIcon icon={MessageAdd01Icon} />
					</GeminiIconAction>
				)}
			</div>

			<div
				data-testid="workspace-mode-switcher"
				role="tablist"
				aria-label="Workspace mode"
				className="flex shrink-0 items-center rounded-full border border-border/70 bg-muted/40 p-0.5"
			>
				<button
					type="button"
					role="tab"
					aria-selected={workspaceMode === "chat"}
					data-testid="mode-chat-btn"
					onClick={() => handleSelectMode("chat")}
					className={cn(
						"flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors cursor-pointer",
						workspaceMode === "chat"
							? "bg-primary text-black shadow-xs"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					<HugeiconsIcon icon={GoogleGeminiIcon} className="size-3.5" />
					<span>Agent</span>
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={workspaceMode === "studio"}
					data-testid="mode-studio-btn"
					onClick={() => handleSelectMode("studio")}
					className={cn(
						"flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors cursor-pointer",
						workspaceMode === "studio"
							? "bg-primary text-black shadow-xs"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					<HugeiconsIcon icon={LayoutTopIcon} className="size-3.5" />
					<span>Studio</span>
				</button>
			</div>

			<nav className="flex flex-1 shrink-0 items-center justify-end gap-2">
				{workspaceMode === "chat" ? (
					<>
						<GeminiContextMeter />
						<Button
							type="button"
							size="sm"
							variant={isChatPreviewOpen ? "secondary" : "outline"}
							onClick={toggleChatPreview}
							data-testid="chat-preview-toggle"
							className="h-8 gap-1.5 rounded-full px-3 text-xs"
						>
							<HugeiconsIcon icon={ViewIcon} className="size-3.5" />
							<span className="hidden sm:inline">
								{isChatPreviewOpen ? "Hide Preview" : "Preview"}
							</span>
						</Button>
					</>
				) : (
					<>
						<GeminiChatTrigger />
						<ExportButton />
					</>
				)}
				<ThemeToggle />
				<Button
					variant="outline"
					size="icon"
					asChild
					aria-label="Settings and AI Personality"
					title="Settings · AI Personality"
					className="size-8 rounded-full"
				>
					<Link href="/settings?tab=personality">
						<Settings className="size-3.5" />
					</Link>
				</Button>
				<UserAccountMenu />
			</nav>
		</header>
	);
}

function ProjectDropdown() {
	const [openDialog, setOpenDialog] = useState<
		"delete" | "rename" | "shortcuts" | null
	>(null);
	const [isExiting, setIsExiting] = useState(false);
	const router = useRouter();
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());

	const handleExit = async () => {
		if (isExiting) return;
		setIsExiting(true);

		try {
			await editor.project.prepareExit();
			editor.project.closeProject();
		} catch (error) {
			console.error("Failed to prepare project exit:", error);
		} finally {
			editor.project.closeProject();
			router.push("/");
			setTimeout(() => {
				if (typeof window !== "undefined" && window.location.pathname.startsWith("/editor")) {
					window.location.href = "/";
				}
			}, 300);
		}
	};

	const handleSaveProjectName = async (newName: string) => {
		if (
			activeProject &&
			newName.trim() &&
			newName !== activeProject.metadata.name
		) {
			try {
				await editor.project.renameProject({
					id: activeProject.metadata.id,
					name: newName.trim(),
				});
			} catch (error) {
				toast.error("Failed to rename project", {
					description:
						error instanceof Error ? error.message : "Please try again",
				});
			} finally {
				setOpenDialog(null);
			}
		}
	};

	const handleDeleteProject = async () => {
		if (activeProject) {
			try {
				await editor.project.deleteProjects({
					ids: [activeProject.metadata.id],
				});
				router.push("/");
			} catch (error) {
				toast.error("Failed to delete project", {
					description:
						error instanceof Error ? error.message : "Please try again",
				});
			} finally {
				setOpenDialog(null);
			}
		}
	};

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="ghost"
						size="icon"
						className="p-1 rounded-sm size-8"
						aria-label="Project menu"
					>
						<SimpleCutLogo className="size-6" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="z-100 w-44">
					<DropdownMenuItem
						onClick={handleExit}
						disabled={isExiting}
						icon={<HugeiconsIcon icon={Logout05Icon} />}
					>
						Exit project
					</DropdownMenuItem>

					<DropdownMenuItem
						onClick={() => setOpenDialog("shortcuts")}
						icon={<HugeiconsIcon icon={CommandIcon} />}
					>
						Shortcuts
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<RenameProjectDialog
				isOpen={openDialog === "rename"}
				onOpenChange={(isOpen) => setOpenDialog(isOpen ? "rename" : null)}
				onConfirm={(newName) => handleSaveProjectName(newName)}
				projectName={activeProject?.metadata.name || ""}
			/>
			<DeleteProjectDialog
				isOpen={openDialog === "delete"}
				onOpenChange={(isOpen) => setOpenDialog(isOpen ? "delete" : null)}
				onConfirm={handleDeleteProject}
				projectNames={[activeProject?.metadata.name || ""]}
			/>
			<ShortcutsDialog
				isOpen={openDialog === "shortcuts"}
				onOpenChange={(isOpen) => setOpenDialog(isOpen ? "shortcuts" : null)}
			/>
		</>
	);
}

function EditableProjectName() {
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());
	const [isEditing, setIsEditing] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const originalNameRef = useRef("");

	const projectName = activeProject?.metadata.name || "";

	const startEditing = () => {
		if (isEditing) return;
		originalNameRef.current = projectName;
		setIsEditing(true);

		requestAnimationFrame(() => {
			inputRef.current?.select();
		});
	};

	const saveEdit = async () => {
		if (!inputRef.current || !activeProject) return;
		const newName = inputRef.current.value.trim();
		setIsEditing(false);

		if (!newName) {
			inputRef.current.value = originalNameRef.current;
			return;
		}

		if (newName !== originalNameRef.current) {
			try {
				await editor.project.renameProject({
					id: activeProject.metadata.id,
					name: newName,
				});
			} catch (error) {
				toast.error("Failed to rename project", {
					description:
						error instanceof Error ? error.message : "Please try again",
				});
			}
		}
	};

	const handleKeyDown = (event: React.KeyboardEvent) => {
		if (event.key === "Enter") {
			event.preventDefault();
			inputRef.current?.blur();
		} else if (event.key === "Escape") {
			event.preventDefault();
			if (inputRef.current) {
				inputRef.current.value = originalNameRef.current;
				inputRef.current.setSelectionRange(0, 0);
			}
			setIsEditing(false);
			inputRef.current?.blur();
		}
	};

	return (
		<input
			ref={inputRef}
			type="text"
			defaultValue={projectName}
			readOnly={!isEditing}
			onClick={startEditing}
			onBlur={saveEdit}
			onKeyDown={handleKeyDown}
			style={{ fieldSizing: "content" }}
			className={cn(
				"min-w-0 max-w-full truncate text-[0.9rem] h-8 px-2 py-1 rounded-sm bg-transparent outline-none cursor-pointer hover:bg-accent hover:text-accent-foreground",
				isEditing && "ring-1 ring-ring cursor-text hover:bg-transparent",
			)}
		/>
	);
}
