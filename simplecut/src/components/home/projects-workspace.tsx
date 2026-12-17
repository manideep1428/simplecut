"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { EditorCore } from "@/core";
import { MigrationDialog } from "@/project/components/migration-dialog";
import { StoragePersistenceDialog } from "@/services/storage/components/storage-persistence-dialog";
import { Button } from "@/components/editor-ui/button";
import { Card, CardContent } from "@/components/editor-ui/card";
import { Checkbox } from "@/components/editor-ui/checkbox";
import { Input } from "@/components/editor-ui/input";
import { Skeleton } from "@/components/editor-ui/skeleton";
import { useEditor } from "@/editor/use-editor";
import { useProjectsStore } from "@/app/projects-store";
import type {
	TProjectMetadata,
	TProjectSortKey,
	TProjectSortOption,
} from "@/project/types";
import { formatTimecode, mediaTimeToSeconds } from "opencut-wasm";
import { formatDate } from "@/utils/date";
import { HugeiconsIcon } from "@hugeicons/react";
import { NewProjectButton } from "@/project/components/new-project-dialog";
import {
	Calendar04Icon,
	GridViewIcon,
	LeftToRightListDashIcon,
	PlusSignIcon,
	Search01Icon,
	Video01Icon,
	MoreHorizontalIcon,
	Delete02Icon,
	Copy01Icon,
	Edit03Icon,
	ArrowDown02Icon,
	InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { OcVideoIcon } from "@/components/icons";
import { storageService } from "@/services/storage/service";
import { isBlankThumbnailDataUrl } from "@/media/project-thumbnail";
import { resolveFirstProjectVideoThumbnail } from "@/media/resolve-project-banner";
import { Label } from "@/components/editor-ui/label";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "@/components/editor-ui/context-menu";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/editor-ui/dropdown-menu";
import { DeleteProjectDialog } from "@/project/components/delete-project-dialog";
import { ProjectInfoDialog } from "@/project/components/project-info-dialog";
import { RenameProjectDialog } from "@/project/components/rename-project-dialog";
import { useWorkspaceStore } from "@/editor/workspace-store";
import { buildEditorHref } from "@/lib/workspace-navigation";
import { LayoutPanelTop, Sparkles } from "lucide-react";
import { cn } from "@/utils/ui";

const formatProjectDuration = ({
	duration,
}: {
	duration: number | undefined;
}): string | null => {
	if (duration === undefined) {
		return null;
	}

	const durationSeconds = mediaTimeToSeconds({ time: duration });
	const format = durationSeconds >= 3600 ? "HH:MM:SS" : "MM:SS";
	return formatTimecode({ time: duration, format }) ?? "";
};

export const VIEW_MODE_OPTIONS = [
	{ mode: "grid" as const, icon: GridViewIcon, label: "Grid view" },
	{ mode: "list" as const, icon: LeftToRightListDashIcon, label: "List view" },
];

export function ProjectsWorkspace({
	embedded = false,
}: {
	embedded?: boolean;
}) {
	const { searchQuery, sortKey, sortOrder, viewMode, isHydrated, setViewMode } =
		useProjectsStore();
	const editor = useEditor();
	const sortOption: TProjectSortOption = `${sortKey}-${sortOrder}`;

	const isLoading = useEditor((e) => e.project.getIsLoading());
	const isInitialized = useEditor((e) => e.project.getIsInitialized());
	const loadError = useEditor((e) => e.project.getLoadError());
	const projectsToDisplay = useEditor((e) =>
		e.project.getFilteredAndSortedProjects({ searchQuery, sortOption }),
	);

	useEffect(() => {
		if (!editor.project.getIsInitialized()) {
			editor.project.loadAllProjects();
		}
	}, [editor.project]);

	return (
		<div className={cn(!embedded && "min-h-[60vh]")}>
			<MigrationDialog />
			<StoragePersistenceDialog />

			{embedded && (
				<div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
					<div>
						<div className="text-primary-strong mb-1.5 text-xs font-medium tracking-wider uppercase">
							Your Workspace
						</div>
						<h2 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
							Recent projects
						</h2>
						<p className="text-muted-foreground mt-1 text-sm">
							Saved locally in your browser with Convex project metadata sync.
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2.5">
						<ProjectsSearchBar className="w-full sm:w-56" />
						<div className="bg-card hidden items-center rounded-lg border p-1 md:flex">
							{VIEW_MODE_OPTIONS.map(({ mode, icon, label }) => (
								<Button
									key={mode}
									variant="ghost"
									size="icon"
									className={cn(
										"size-8 rounded-md hover:bg-background",
										isHydrated && viewMode === mode && "!bg-accent",
									)}
									onClick={() => setViewMode({ viewMode: mode })}
									aria-label={label}
									aria-pressed={isHydrated && viewMode === mode}
								>
									<HugeiconsIcon icon={icon} className="size-4" />
								</Button>
							))}
						</div>
						<NewProjectButton className="gap-1.5 px-4 text-black">
							<HugeiconsIcon icon={PlusSignIcon} className="size-4" />
							<span>New project</span>
						</NewProjectButton>
					</div>
				</div>
			)}

			<ProjectsToolbar
				projectIds={projectsToDisplay.map((p) => p.id)}
				embedded={embedded}
			/>

			<div className={cn("pt-3 pb-6 flex flex-col gap-4", !embedded && "px-4")}>
				{loadError ? (
					<LoadErrorState
						message={loadError}
						onRetry={() => editor.project.loadAllProjects()}
					/>
				) : isLoading || !isInitialized ? (
					<ProjectsSkeleton />
				) : projectsToDisplay.length === 0 ? (
					<EmptyState />
				) : (
					<div
						className={
							viewMode === "grid"
								? "xs:grid-cols-2 grid grid-cols-1 gap-6 sm:grid-cols-3 lg:grid-cols-4"
								: "flex flex-col"
						}
					>
						{projectsToDisplay.map((project) => (
							<ProjectItem
								key={project.id}
								project={project}
								allProjectIds={projectsToDisplay.map((p) => p.id)}
							/>
						))}
					</div>
				)}
			</div>
		</div>
	);
}

const SORT_LABELS: Record<TProjectSortKey, string> = {
	createdAt: "Created",
	updatedAt: "Modified",
	name: "Name",
	duration: "Duration",
};

function ProjectsToolbar({
	projectIds,
	embedded,
}: {
	projectIds: string[];
	embedded?: boolean;
}) {
	const {
		selectedProjectIds,
		sortKey,
		sortOrder,
		setSortOrder,
		setSelectedProjects,
		clearSelectedProjects,
		viewMode,
		setViewMode,
	} = useProjectsStore();

	const selectedProjectCount = selectedProjectIds.length;
	const isAllSelected =
		projectIds.length > 0 && selectedProjectCount === projectIds.length;
	const hasSomeSelected =
		selectedProjectCount > 0 && selectedProjectCount < projectIds.length;

	const handleSelectAll = ({ checked }: { checked: boolean }) => {
		if (checked) {
			setSelectedProjects({ projectIds });
			return;
		}
		clearSelectedProjects();
	};

	return (
		<div
			className={cn(
				"flex items-center justify-between h-12 rounded-xl border bg-card/50 px-3",
				!embedded && "sticky top-16 z-10 bg-background rounded-none border-x-0 border-t-0 px-6 h-14",
			)}
		>
			<div className="flex items-center gap-2">
				<Label
					className="flex items-center gap-3 cursor-pointer px-1"
					htmlFor="select-all-projects"
				>
					<Checkbox
						className="size-4.5"
						id="select-all-projects"
						checked={
							isAllSelected ? true : hasSomeSelected ? "indeterminate" : false
						}
						onCheckedChange={(checked) =>
							handleSelectAll({ checked: checked === true })
						}
					/>
					<span className="text-muted-foreground text-sm hidden md:block">
						Select all
					</span>
				</Label>

				<div className="h-4 w-px bg-border/50" />

				<SortDropdown>
					<Button variant="text" className="text-muted-foreground pl-2">
						{SORT_LABELS[sortKey]}
					</Button>
				</SortDropdown>
				<Button
					variant="text"
					className="text-muted-foreground"
					onClick={() =>
						setSortOrder({
							sortOrder: sortOrder === "asc" ? "desc" : "asc",
						})
					}
					onKeyDown={(event) => {
						if (event.key === "Enter" || event.key === " ") {
							setSortOrder({
								sortOrder: sortOrder === "asc" ? "desc" : "asc",
							});
						}
					}}
					aria-label={`Sort ${sortOrder === "asc" ? "ascending" : "descending"}`}
				>
					<HugeiconsIcon
						icon={ArrowDown02Icon}
						className={sortOrder === "asc" ? "rotate-180" : ""}
					/>
				</Button>

				<div className="h-4 w-px bg-border/50 block md:hidden" />

				<div className="flex md:hidden items-center gap-3">
					{VIEW_MODE_OPTIONS.map(({ mode, icon, label }) => (
						<Button
							key={mode}
							variant="text"
							onClick={() => setViewMode({ viewMode: mode })}
							aria-label={label}
						>
							<HugeiconsIcon
								icon={icon}
								className={cn(
									viewMode === mode ? "text-primary-strong" : "text-muted-foreground",
								)}
							/>
						</Button>
					))}
				</div>
			</div>
			{selectedProjectCount > 0 ? <ProjectActions /> : null}
		</div>
	);
}

export function ProjectsSearchBar({ className }: { className?: string }) {
	const { searchQuery, setSearchQuery } = useProjectsStore();

	return (
		<div className={cn("relative", className)}>
			<HugeiconsIcon
				icon={Search01Icon}
				className="text-muted-foreground pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2"
				aria-hidden="true"
			/>
			<Input
				placeholder="Search projects..."
				value={searchQuery}
				onChange={(event) => setSearchQuery({ query: event.target.value })}
				className="pl-9 h-9"
			/>
		</div>
	);
}

const PROJECT_ACTIONS = [
	{
		id: "duplicate",
		label: "Duplicate",
		icon: Copy01Icon,
		variant: "outline" as const,
	},
	{
		id: "delete",
		label: "Delete",
		icon: Delete02Icon,
		variant: "destructive-foreground" as const,
	},
] as const;

async function deleteProjects({
	editor,
	ids,
}: {
	editor: EditorCore;
	ids: string[];
}) {
	await editor.project.deleteProjects({ ids });
}

async function duplicateProjects({
	editor,
	ids,
}: {
	editor: EditorCore;
	ids: string[];
}) {
	await editor.project.duplicateProjects({ ids });
}

async function renameProject({
	editor,
	id,
	name,
}: {
	editor: EditorCore;
	id: string;
	name: string;
}) {
	await editor.project.renameProject({ id, name });
}

function ProjectActions() {
	const editor = useEditor();
	const { selectedProjectIds, clearSelectedProjects } = useProjectsStore();
	const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

	const savedProjects = editor.project.getSavedProjects();
	const selectedProjectNames = savedProjects
		.filter((project) => selectedProjectIds.includes(project.id))
		.map((project) => project.name);

	const handleDuplicate = async () => {
		await duplicateProjects({ editor, ids: selectedProjectIds });
		clearSelectedProjects();
	};

	const handleDeleteClick = () => {
		setIsDeleteDialogOpen(true);
	};

	const handleDeleteConfirm = async () => {
		await deleteProjects({ editor, ids: selectedProjectIds });
		clearSelectedProjects();
		setIsDeleteDialogOpen(false);
	};

	const actionHandlers: Record<string, () => void> = {
		duplicate: handleDuplicate,
		delete: handleDeleteClick,
	};

	return (
		<>
			<div className="flex items-center gap-2">
				<div className="hidden sm:flex items-center gap-2">
					{PROJECT_ACTIONS.map((action) => (
						<Button
							key={action.id}
							size="icon"
							variant={action.variant}
							className="size-8"
							onClick={actionHandlers[action.id]}
						>
							<HugeiconsIcon icon={action.icon} />
						</Button>
					))}
				</div>

				<DropdownMenu>
					<DropdownMenuTrigger asChild className="sm:hidden">
						<Button size="icon" variant="outline" className="size-8">
							<HugeiconsIcon icon={MoreHorizontalIcon} />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						{PROJECT_ACTIONS.map((action) => (
							<DropdownMenuItem
								key={action.id}
								variant={action.id === "delete" ? "destructive" : undefined}
								onClick={actionHandlers[action.id]}
							>
								<HugeiconsIcon icon={action.icon} />
								{action.label}
							</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			</div>

			<DeleteProjectDialog
				isOpen={isDeleteDialogOpen}
				onOpenChange={setIsDeleteDialogOpen}
				projectNames={selectedProjectNames}
				onConfirm={handleDeleteConfirm}
			/>
		</>
	);
}

function SortDropdown({ children }: { children: React.ReactNode }) {
	const { sortKey, setSortKey } = useProjectsStore();

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
			<DropdownMenuContent className="w-48" align="center">
				<DropdownMenuCheckboxItem
					checked={sortKey === "createdAt"}
					onCheckedChange={() => setSortKey({ sortKey: "createdAt" })}
				>
					Created
				</DropdownMenuCheckboxItem>
				<DropdownMenuCheckboxItem
					checked={sortKey === "updatedAt"}
					onCheckedChange={() => setSortKey({ sortKey: "updatedAt" })}
				>
					Modified
				</DropdownMenuCheckboxItem>
				<DropdownMenuCheckboxItem
					checked={sortKey === "name"}
					onCheckedChange={() => setSortKey({ sortKey: "name" })}
				>
					Name
				</DropdownMenuCheckboxItem>
				<DropdownMenuCheckboxItem
					checked={sortKey === "duration"}
					onCheckedChange={() => setSortKey({ sortKey: "duration" })}
				>
					Duration
				</DropdownMenuCheckboxItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function ProjectThumbnailMedia({
	thumbnail,
	fallbackVideoUrl,
	iconClassName,
}: {
	thumbnail: string | null | undefined;
	fallbackVideoUrl: string | null;
	iconClassName: string;
}) {
	if (thumbnail) {
		return (
			<Image
				src={thumbnail}
				alt="Project thumbnail"
				fill
				className="object-cover"
			/>
		);
	}
	if (fallbackVideoUrl) {
		const previewSrc = fallbackVideoUrl.includes("#")
			? fallbackVideoUrl
			: `${fallbackVideoUrl}#t=0.5`;
		return (
			<video
				src={previewSrc}
				muted
				playsInline
				preload="metadata"
				className="size-full object-cover pointer-events-none"
			/>
		);
	}
	return (
		<div className="flex size-full items-center justify-center">
			<OcVideoIcon className={`text-muted-foreground shrink-0 ${iconClassName}`} />
		</div>
	);
}

function ProjectItem({
	project,
	allProjectIds,
}: {
	project: TProjectMetadata;
	allProjectIds: string[];
}) {
	const {
		selectedProjectIds,
		viewMode,
		setProjectSelected,
		selectProjectRange,
	} = useProjectsStore();
	const workspaceMode = useWorkspaceStore((state) => state.workspaceMode);
	const projectHref = buildEditorHref({
		projectId: project.id,
		mode: workspaceMode,
	});
	const agentHref = buildEditorHref({ projectId: project.id, mode: "chat" });
	const studioHref = buildEditorHref({
		projectId: project.id,
		mode: "studio",
	});
	const selectedProjectIdSet = new Set(selectedProjectIds);
	const isSelected = selectedProjectIdSet.has(project.id);
	const selectedProjectCount = selectedProjectIds.length;
	const [isDropdownOpen, setIsDropdownOpen] = useState(false);
	const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false);
	const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
	const [isInfoDialogOpen, setIsInfoDialogOpen] = useState(false);
	const editor = useEditor();
	const durationLabel = formatProjectDuration({ duration: project.duration });
	const isMultiSelect = selectedProjectCount > 1;
	const isGridView = viewMode === "grid";
	const [bannerThumb, setBannerThumb] = useState<string | null | undefined>(
		project.thumbnail,
	);
	const [fallbackVideoUrl, setFallbackVideoUrl] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		setBannerThumb(project.thumbnail);
		setFallbackVideoUrl(null);

		void (async () => {
			const blank = await isBlankThumbnailDataUrl(project.thumbnail);
			if (cancelled || !blank) return;

			// Replace blank/black saved placeholder immediately rather than showing a solid black box.
			setBannerThumb(null);

			const resolved = await resolveFirstProjectVideoThumbnail({
				projectId: project.id,
			});
			if (cancelled) return;

			if (resolved.thumbnail) {
				setBannerThumb(resolved.thumbnail);
				void storageService
					.repairProjectThumbnail({
						projectId: project.id,
						thumbnail: resolved.thumbnail,
					})
					.catch(() => {});
			} else if (resolved.fallbackVideoUrl) {
				setFallbackVideoUrl(resolved.fallbackVideoUrl);
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [project.id, project.thumbnail]);

	const handleRename = () => setIsRenameDialogOpen(true);
	const handleDuplicate = async () => {
		await duplicateProjects({ editor, ids: [project.id] });
	};
	const handleDeleteClick = () => setIsDeleteDialogOpen(true);
	const handleInfoClick = () => setIsInfoDialogOpen(true);
	const handleDeleteConfirm = async () => {
		await deleteProjects({ editor, ids: [project.id] });
		setIsDeleteDialogOpen(false);
	};

	const handleCheckboxChange = ({
		checked,
		shiftKey,
	}: {
		checked: boolean;
		shiftKey: boolean;
	}) => {
		if (shiftKey && checked) {
			selectProjectRange({ projectId: project.id, allProjectIds });
			return;
		}
		setProjectSelected({ projectId: project.id, isSelected: checked });
	};

	const gridContent = (
		<Card
			className={cn(
				"bg-card/40 overflow-hidden rounded-xl border p-0 transition-colors duration-200",
				isSelected ? "border-primary-strong ring-primary-strong/20 ring-2" : "hover:border-primary/60",
			)}
		>
			<div className="bg-muted relative aspect-video overflow-hidden">
				<div className="absolute inset-0 motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-[cubic-bezier(.23,1,.32,1)] motion-safe:pointer-fine:group-hover/preview:scale-105">
					<ProjectThumbnailMedia
						thumbnail={bannerThumb}
						fallbackVideoUrl={fallbackVideoUrl}
						iconClassName="size-12"
					/>
				</div>

				{durationLabel && (
					<div className="absolute bottom-2 right-2 bg-black/75 text-white text-xs font-semibold px-2 py-0.5 rounded-sm">
						{durationLabel}
					</div>
				)}
			</div>

			<CardContent className="flex flex-col gap-1.5 px-3.5 py-3">
				<h3 className="group-hover:text-foreground/90 line-clamp-1 text-sm leading-snug font-medium">
					{project.name}
				</h3>
				<div className="text-muted-foreground flex items-center gap-1.5 text-xs">
					<HugeiconsIcon icon={Calendar04Icon} className="size-3.5" />
					<span>Created {formatDate({ date: project.createdAt })}</span>
				</div>
			</CardContent>
		</Card>
	);

	const listRowContent = (
		<div className="flex items-center gap-3 flex-1 min-w-0">
			<div className="bg-muted relative size-10 rounded overflow-hidden shrink-0">
				<ProjectThumbnailMedia
					thumbnail={bannerThumb}
					fallbackVideoUrl={fallbackVideoUrl}
					iconClassName="size-5"
				/>
			</div>

			<h3 className="group-hover:text-foreground/90 text-sm font-medium truncate flex-1 min-w-0">
				{project.name}
			</h3>

			<span className="text-muted-foreground text-sm shrink-0 hidden sm:block">
				{durationLabel ?? "—"}
			</span>

			<span className="text-muted-foreground text-sm shrink-0 w-auto pl-8 text-right hidden xs:block">
				{formatDate({ date: project.createdAt })}
			</span>
		</div>
	);

	const listContent = (
		<div
			className={`flex items-center gap-4 py-2 px-4 border-b border-border/50 ${
				isSelected ? "bg-primary/5" : ""
			}`}
		>
			<Checkbox
				aria-label={`Select ${project.name}`}
				checked={isSelected}
				onMouseDown={(event) => event.preventDefault()}
				onClick={(event) => {
					handleCheckboxChange({
						checked: !isSelected,
						shiftKey: event.shiftKey,
					});
				}}
				onCheckedChange={() => {}}
				className="size-5 shrink-0"
			/>

			<Link href={projectHref} className="flex-1 min-w-0">
				{listRowContent}
			</Link>

			{!isMultiSelect && (
				<ProjectMenu
					isOpen={isDropdownOpen}
					onOpenChange={setIsDropdownOpen}
					variant="list"
					agentHref={agentHref}
					studioHref={studioHref}
					onRenameClick={handleRename}
					onDuplicateClick={handleDuplicate}
					onDeleteClick={handleDeleteClick}
					onInfoClick={handleInfoClick}
				/>
			)}
		</div>
	);

	return (
		<>
			<ContextMenu>
				<ContextMenuTrigger asChild>
					<div className="group relative">
						{isGridView ? (
							<>
								<Link
									href={projectHref}
									className="group/preview focus-visible:ring-primary-strong block rounded-xl focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
								>
									{gridContent}
								</Link>

								<Checkbox
									aria-label={`Select ${project.name}`}
									checked={isSelected}
									onMouseDown={(event) => event.preventDefault()}
									onClick={(event) => {
										handleCheckboxChange({
											checked: !isSelected,
											shiftKey: event.shiftKey,
										});
									}}
									onCheckedChange={() => {}}
									className={cn(
										"absolute top-3 left-3 z-10 size-5 cursor-pointer shadow-sm transition-opacity duration-200",
										!isSelected && !isDropdownOpen && projectActionVisibility,
									)}
								/>

								{!isMultiSelect && (
									<ProjectMenu
										isOpen={isDropdownOpen}
										onOpenChange={setIsDropdownOpen}
										agentHref={agentHref}
										studioHref={studioHref}
										onRenameClick={handleRename}
										onDuplicateClick={handleDuplicate}
										onDeleteClick={handleDeleteClick}
										onInfoClick={handleInfoClick}
									/>
								)}
							</>
						) : (
							listContent
						)}
					</div>
				</ContextMenuTrigger>
				<ProjectContextMenuContent
					onRenameClick={handleRename}
					onDuplicateClick={handleDuplicate}
					onDeleteClick={handleDeleteClick}
					onInfoClick={handleInfoClick}
				/>
			</ContextMenu>

			<RenameProjectDialog
				isOpen={isRenameDialogOpen}
				onOpenChange={setIsRenameDialogOpen}
				projectName={project.name}
				onConfirm={async (newName) => {
					await renameProject({ editor, id: project.id, name: newName });
					setIsRenameDialogOpen(false);
				}}
			/>

			<DeleteProjectDialog
				isOpen={isDeleteDialogOpen}
				onOpenChange={setIsDeleteDialogOpen}
				projectNames={[project.name]}
				onConfirm={handleDeleteConfirm}
			/>

			<ProjectInfoDialog
				isOpen={isInfoDialogOpen}
				onOpenChange={setIsInfoDialogOpen}
				project={project}
			/>
		</>
	);
}

function ProjectContextMenuContent({
	onRenameClick,
	onDuplicateClick,
	onDeleteClick,
	onInfoClick,
}: {
	onRenameClick: () => void;
	onDuplicateClick: () => void;
	onDeleteClick: () => void;
	onInfoClick: () => void;
}) {
	return (
		<ContextMenuContent>
			<ContextMenuItem
				icon={<HugeiconsIcon icon={Edit03Icon} />}
				onClick={onRenameClick}
			>
				Rename
			</ContextMenuItem>
			<ContextMenuItem
				icon={<HugeiconsIcon icon={Copy01Icon} />}
				onClick={onDuplicateClick}
			>
				Duplicate
			</ContextMenuItem>
			<ContextMenuItem
				icon={<HugeiconsIcon icon={InformationCircleIcon} />}
				onClick={onInfoClick}
			>
				Info
			</ContextMenuItem>
			<ContextMenuSeparator />
			<ContextMenuItem
				variant="destructive"
				icon={<HugeiconsIcon icon={Delete02Icon} />}
				onClick={onDeleteClick}
			>
				Delete
			</ContextMenuItem>
		</ContextMenuContent>
	);
}

// Touch devices have no hover, and keyboard users need to see the next action.
const projectActionVisibility =
	"[@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100";

function ProjectMenu({
	isOpen,
	onOpenChange,
	variant = "grid",
	agentHref,
	studioHref,
	onRenameClick,
	onDuplicateClick,
	onDeleteClick,
	onInfoClick,
}: {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	variant?: "grid" | "list";
	agentHref: string;
	studioHref: string;
	onRenameClick: () => void;
	onDuplicateClick: () => void;
	onDeleteClick: () => void;
	onInfoClick: () => void;
}) {
	const isGrid = variant === "grid";

	return (
		<DropdownMenu open={isOpen} onOpenChange={onOpenChange}>
			<DropdownMenuTrigger asChild>
				<Button
					variant="background"
					className={
						isGrid
							? cn("absolute top-3 right-3 z-10 shadow-sm", !isOpen && projectActionVisibility)
							: "!bg-transparent !shadow-none"
					}
					size="icon"
					aria-label="Project menu"
					onClick={(event) => event.stopPropagation()}
					onMouseDown={(event) => event.stopPropagation()}
				>
					<HugeiconsIcon
						icon={MoreHorizontalIcon}
						className="text-foreground"
						aria-hidden="true"
					/>
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent className="w-52" align="end">
				<DropdownMenuItem asChild>
					<Link href={agentHref} className="flex items-center gap-2 cursor-pointer">
						<Sparkles className="size-4" />
						<span>Open in Agent Mode</span>
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem asChild>
					<Link href={studioHref} className="flex items-center gap-2 cursor-pointer">
						<LayoutPanelTop className="size-4" />
						<span>Open in Studio Mode</span>
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem
					onClick={() => {
						onRenameClick();
						onOpenChange(false);
					}}
				>
					<HugeiconsIcon icon={Edit03Icon} />
					Rename
				</DropdownMenuItem>
				<DropdownMenuItem
					onClick={() => {
						onDuplicateClick();
						onOpenChange(false);
					}}
				>
					<HugeiconsIcon icon={Copy01Icon} />
					Duplicate
				</DropdownMenuItem>
				<DropdownMenuItem
					onClick={() => {
						onInfoClick();
						onOpenChange(false);
					}}
				>
					<HugeiconsIcon icon={InformationCircleIcon} />
					Info
				</DropdownMenuItem>
				<DropdownMenuItem
					variant="destructive"
					onClick={() => {
						onDeleteClick();
						onOpenChange(false);
					}}
				>
					<HugeiconsIcon icon={Delete02Icon} />
					Delete
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function ProjectsSkeleton() {
	const skeletonIds = Array.from(
		{ length: 4 },
		(_, index) => `skeleton-${index}`,
	);

	return (
		<div className="xs:grid-cols-2 grid grid-cols-1 gap-6 sm:grid-cols-3 lg:grid-cols-4">
			{skeletonIds.map((skeletonId) => (
				<Card
					key={skeletonId}
					className="bg-card/40 overflow-hidden rounded-xl border p-0"
				>
					<div className="bg-muted relative aspect-video">
						<div className="absolute inset-0">
							<Skeleton className="bg-muted/50 size-full" />
						</div>
					</div>
					<CardContent className="flex flex-col gap-2 px-3.5 py-3">
						<Skeleton className="bg-muted/50 h-4 w-3/4" />
						<div className="text-muted-foreground flex items-center gap-1.5">
							<Skeleton className="bg-muted/50 size-3.5" />
							<Skeleton className="bg-muted/50 h-3.5 w-24" />
						</div>
					</CardContent>
				</Card>
			))}
		</div>
	);
}

function LoadErrorState({
	message,
	onRetry,
}: {
	message: string;
	onRetry: () => void;
}) {
	return (
		<div
			role="alert"
			className="flex flex-col items-center justify-center gap-5 rounded-xl border bg-card/30 py-14 text-center"
		>
			<div className="flex flex-col items-center gap-2">
				<h3 className="text-lg font-medium">Couldn&apos;t load projects</h3>
				<p className="text-muted-foreground max-w-md text-sm">{message}</p>
			</div>
			<Button variant="outline" size="lg" onClick={onRetry}>
				Try again
			</Button>
		</div>
	);
}

function EmptyState() {
	const { searchQuery, setSearchQuery } = useProjectsStore();
	const editor = useEditor();
	const savedProjects = editor.project.getSavedProjects();

	if (savedProjects.length > 0) {
		return (
			<div className="flex flex-col items-center justify-center gap-5 rounded-xl border bg-card/30 py-14 text-center">
				<div className="flex flex-col items-center gap-4">
					<HugeiconsIcon
						icon={Search01Icon}
						className="text-muted-foreground size-12 bg-accent/35 border rounded-lg p-3"
					/>
					<div className="flex flex-col items-center gap-1.5">
						<h3 className="text-lg font-medium">No results found</h3>
						<p className="text-muted-foreground max-w-md text-sm">
							Your search for &ldquo;{searchQuery}&rdquo; did not return any results.
						</p>
					</div>
				</div>
				<Button
					onClick={() => setSearchQuery({ query: "" })}
					variant="outline"
					size="lg"
				>
					Clear search
				</Button>
			</div>
		);
	}

	return (
		<div className="flex flex-col items-center justify-center gap-5 rounded-2xl border border-dashed bg-card/30 py-14 text-center">
			<div className="flex flex-col items-center gap-2">
				<div className="bg-muted/40 flex size-14 items-center justify-center rounded-full">
					<HugeiconsIcon
						icon={Video01Icon}
						className="text-muted-foreground size-7"
					/>
				</div>
				<h3 className="text-lg font-medium">No projects yet</h3>
				<p className="text-muted-foreground max-w-md text-sm">
					Create your first project on this Dashboard — choose Agent Mode or
					Studio Mode to get started.
				</p>
			</div>
			<NewProjectButton size="lg" className="gap-2 text-black">
				<HugeiconsIcon icon={PlusSignIcon} />
				Create your first project
			</NewProjectButton>
		</div>
	);
}
