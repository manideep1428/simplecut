import { useState } from "react";
import { toast } from "sonner";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { usePreviewInteraction } from "@/preview/hooks/use-preview-interaction";
import type { SnapLine } from "@/preview/preview-snap";
import { TransformHandles } from "./transform-handles";
import { MaskHandles } from "./mask-handles";
import { SnapGuides } from "./snap-guides";
import { TextEditOverlay } from "./text-edit-overlay";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { useEditor } from "@/editor/use-editor";
import { useGeminiChatStore } from "@/gemini/chat-store";
import { VERTICAL_SAFE_AREA } from "@/captions/types";
import {
	isEditLockedByUpload,
	useMediaUploadStore,
} from "@/media/upload-store";

export function PreviewInteractionOverlay() {
	const [snapLines, setSnapLines] = useState<SnapLine[]>([]);
	const editor = useEditor();
	const activeProjectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id);
	const isEditLocked = useMediaUploadStore((s) =>
		isEditLockedByUpload(s.tasks, activeProjectId),
	);
	const viewport = usePreviewViewport();
	const selectedElements = useEditor((e) => e.selection.getSelectedElements());
	const activeTabPerType = usePropertiesStore((s) => s.activeTabPerType);
	// "Edit with AI" picking covers the preview; handles would only distract.
	const isPickingForAi = useGeminiChatStore((state) => state.isPicking);

	const selectedRef =
		selectedElements.length === 1 ? selectedElements[0] : null;
	const activeTrack = selectedRef
		? editor.timeline.getTrackById({ trackId: selectedRef.trackId })
		: null;
	const activeElement =
		activeTrack?.elements.find(
			(element) => element.id === selectedRef?.elementId,
		) ?? null;
	const isMaskMode = activeElement
		? activeTabPerType[activeElement.type] === "masks"
		: false;
	const isCaptionSelected =
		activeElement?.type === "text" && Boolean(activeElement.captionChunkId);
	const canvasSize = useEditor((e) => e.project.getActive().settings.canvasSize);
	const isVerticalVideo = canvasSize.height > canvasSize.width;

	const {
		onPointerDown,
		onPointerMove,
		onPointerUp,
		onDoubleClick,
		editingText,
		commitTextEdit,
	} = usePreviewInteraction({
		onSnapLinesChange: setSnapLines,
		isMaskMode,
	});

	const handlePointerDown = (event: React.PointerEvent) => {
		if (viewport.handlePanPointerDown({ event })) {
			return;
		}
		if (isEditLocked) {
			toast.info("Wait for the video upload to finish before editing.");
			return;
		}

		onPointerDown(event);
	};

	const handlePointerMove = (event: React.PointerEvent) => {
		if (viewport.handlePanPointerMove({ event })) {
			return;
		}
		if (isEditLocked) {
			return;
		}

		onPointerMove(event);
	};

	const handlePointerUp = (event: React.PointerEvent) => {
		if (viewport.handlePanPointerUp({ event })) {
			return;
		}
		if (isEditLocked) {
			return;
		}

		onPointerUp(event);
	};

	return (
		<div className="absolute inset-0">
			<div
				className="absolute inset-0 pointer-events-auto"
				role="application"
				aria-label="Preview canvas"
				style={{
					cursor: isEditLocked
						? "not-allowed"
						: viewport.isPanning
							? "grabbing"
							: viewport.canPan
								? "default"
								: undefined,
				}}
				onPointerDown={handlePointerDown}
				onPointerMove={handlePointerMove}
				onPointerUp={handlePointerUp}
				onPointerCancel={handlePointerUp}
				onDoubleClick={isEditLocked ? undefined : onDoubleClick}
				onDragStart={(e) => e.preventDefault()}
			/>
			{isEditLocked ? null : editingText ? (
				<TextEditOverlay
					trackId={editingText.trackId}
					elementId={editingText.elementId}
					element={editingText.element}
					onCommit={commitTextEdit}
				/>
			) : isPickingForAi ? null : isMaskMode ? (
				<MaskHandles onSnapLinesChange={setSnapLines} />
			) : (
				<TransformHandles onSnapLinesChange={setSnapLines} />
			)}
			<SnapGuides lines={snapLines} />
			{isCaptionSelected && isVerticalVideo ? (
				<div
					className="pointer-events-none absolute border border-dashed border-amber-400/50 rounded-sm"
					style={{
						left:
							viewport.sceneLeft +
							viewport.sceneWidth * VERTICAL_SAFE_AREA.minX,
						top:
							viewport.sceneTop +
							viewport.sceneHeight * VERTICAL_SAFE_AREA.minY,
						width:
							viewport.sceneWidth *
							(VERTICAL_SAFE_AREA.maxX - VERTICAL_SAFE_AREA.minX),
						height:
							viewport.sceneHeight *
							(VERTICAL_SAFE_AREA.maxY - VERTICAL_SAFE_AREA.minY),
					}}
					aria-hidden
				>
					<span className="bg-amber-500/80 text-black px-1.5 py-0.5 text-[10px] font-medium rounded-br">
						Safe Area
					</span>
				</div>
			) : null}
		</div>
	);
}
