"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ComponentProps, type FormEvent } from "react";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { toast } from "sonner";
import { LayoutPanelTop, Sparkles, Check } from "lucide-react";
import { Button } from "@/components/editor-ui/button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/editor-ui/dialog";
import { Input } from "@/components/editor-ui/input";
import { Label } from "@/components/editor-ui/label";
import { useEditor } from "@/editor/use-editor";
import { useWorkspaceStore, type WorkspaceMode } from "@/editor/workspace-store";
import { buildEditorHref } from "@/lib/workspace-navigation";
import { cn } from "@/utils/ui";

export const MAX_PROJECT_NAME_LENGTH = 100;

/**
 * Dashboard button that opens the New Project modal where users select
 * Agent Mode or Studio Mode first, then enter a project name.
 */
export function NewProjectButton({
	children,
	defaultMode,
	...buttonProps
}: Omit<ComponentProps<typeof Button>, "onClick"> & {
	defaultMode?: WorkspaceMode;
}) {
	const [isOpen, setIsOpen] = useState(false);
	const router = useRouter();
	const { user, loading } = useAuth();

	const handleClick = () => {
		if (!loading && !user) {
			router.push("/sign-in?returnTo=%2Fprojects");
			return;
		}
		setIsOpen(true);
	};

	return (
		<>
			<Button {...buttonProps} onClick={handleClick}>
				{children}
			</Button>
			<NewProjectDialog
				isOpen={isOpen}
				onOpenChange={setIsOpen}
				defaultMode={defaultMode}
			/>
		</>
	);
}

const MODE_OPTIONS: Array<{
	mode: WorkspaceMode;
	title: string;
	badge: string;
	description: string;
	icon: typeof Sparkles;
}> = [
	{
		mode: "chat",
		title: "Agent Mode",
		badge: "AI-First",
		description:
			"Full-screen AI editing chat for style transfers, captions, music, and smart cuts.",
		icon: Sparkles,
	},
	{
		mode: "studio",
		title: "Studio Mode",
		badge: "Timeline",
		description:
			"Multi-track timeline editor with precision trimming, layers, and live inspector.",
		icon: LayoutPanelTop,
	},
];

function NewProjectDialog({
	isOpen,
	onOpenChange,
	defaultMode,
}: {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	defaultMode?: WorkspaceMode;
}) {
	const editor = useEditor();
	const router = useRouter();
	const storedMode = useWorkspaceStore((state) => state.workspaceMode);
	const setWorkspaceMode = useWorkspaceStore((state) => state.setWorkspaceMode);

	const [selectedMode, setSelectedMode] = useState<WorkspaceMode>(
		defaultMode ?? storedMode ?? "chat",
	);
	const [name, setName] = useState("");
	const [isCreating, setIsCreating] = useState(false);

	useEffect(() => {
		if (isOpen) {
			setName("");
			setIsCreating(false);
			setSelectedMode(defaultMode ?? storedMode ?? "chat");
		}
	}, [isOpen, defaultMode, storedMode]);

	const trimmedName = name.trim();

	const handleOpenChange = (open: boolean) => {
		if (isCreating) return;
		if (open) {
			setName("");
			setSelectedMode(defaultMode ?? storedMode ?? "chat");
		}
		onOpenChange(open);
	};

	const handleSubmit = async (event: FormEvent) => {
		event.preventDefault();
		if (!trimmedName || isCreating) return;

		setIsCreating(true);
		try {
			setWorkspaceMode(selectedMode);
			const projectId = await editor.project.createNewProject({
				name: trimmedName,
			});
			router.push(buildEditorHref({ projectId, mode: selectedMode }));
		} catch (error) {
			setIsCreating(false);
			toast.error("Failed to create project", {
				description:
					error instanceof Error ? error.message : "Please try again",
			});
		}
	};

	return (
		<Dialog open={isOpen} onOpenChange={handleOpenChange}>
			<DialogContent className="sm:max-w-lg">
				<form onSubmit={handleSubmit} className="contents">
					<DialogHeader>
						<DialogTitle>Create new project</DialogTitle>
						<DialogDescription>
							Select whether to start in Agent Mode or Studio Mode, then name
							your project.
						</DialogDescription>
					</DialogHeader>

					<DialogBody className="gap-4">
						<div className="space-y-2">
							<Label>1. Choose starting mode</Label>
							<div
								role="radiogroup"
								aria-label="Starting workspace mode"
								className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
							>
								{MODE_OPTIONS.map((option) => {
									const Icon = option.icon;
									const isSelected = selectedMode === option.mode;
									return (
										<button
											key={option.mode}
											type="button"
											role="radio"
											aria-checked={isSelected}
											data-testid={`select-mode-${option.mode}`}
											disabled={isCreating}
											onClick={() => setSelectedMode(option.mode)}
											className={cn(
												"flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-all cursor-pointer",
												isSelected
													? "border-primary bg-primary/10 ring-1 ring-primary"
													: "border-border bg-card/50 hover:border-border hover:bg-accent/50",
											)}
										>
											<div className="flex w-full items-center justify-between gap-2">
												<span className="inline-flex items-center gap-1.5 text-sm font-semibold">
													<Icon className="size-4 text-primary-strong" />
													{option.title}
												</span>
												<span
													className={cn(
														"inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium",
														isSelected
															? "bg-primary text-black"
															: "bg-muted text-muted-foreground",
													)}
												>
													{isSelected && <Check className="size-2.5" />}
													{option.badge}
												</span>
											</div>
											<p className="text-muted-foreground text-xs leading-relaxed">
												{option.description}
											</p>
										</button>
									);
								})}
							</div>
						</div>

						<div className="space-y-2">
							<Label htmlFor="new-project-name">2. Project name</Label>
							<Input
								id="new-project-name"
								value={name}
								onChange={(event) => setName(event.target.value)}
								placeholder="My video"
								maxLength={MAX_PROJECT_NAME_LENGTH}
								autoComplete="off"
								autoFocus
								disabled={isCreating}
							/>
						</div>
					</DialogBody>

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => handleOpenChange(false)}
							disabled={isCreating}
						>
							Cancel
						</Button>
						<Button
							type="submit"
							data-testid="create-project-submit"
							disabled={!trimmedName || isCreating}
							className="text-black"
						>
							{isCreating
								? "Creating…"
								: selectedMode === "chat"
									? "Create in Agent Mode"
									: "Create in Studio Mode"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
