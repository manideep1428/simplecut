import { create } from "zustand";
import type { EditorCore } from "@/core";
import { clamp } from "@/utils/math";
import {
	captionActions,
	getSceneCaptionsState,
} from "./commands";

interface CaptionUiStore {
	editSelectedChunkOnly: boolean;
	setEditSelectedChunkOnly: (value: boolean) => void;
}

export const useCaptionUiStore = create<CaptionUiStore>((set) => ({
	editSelectedChunkOnly: false,
	setEditSelectedChunkOnly: (editSelectedChunkOnly) =>
		set({ editSelectedChunkOnly }),
}));

/**
 * After dragging or corner-resizing a caption element on the preview canvas,
 * converts the element's canvas position/scale into fractional `(x, y)` coordinates
 * and `fontSize` on the caption style (or per-caption override), keeping preview & export aligned.
 */
export function syncCaptionStyleFromCommittedElements({
	editor,
}: {
	editor: EditorCore;
}): void {
	const selected = editor.selection.getSelectedElements();
	if (selected.length !== 1) return;

	const ref = selected[0]!;
	const track = editor.timeline.getTrackById({ trackId: ref.trackId });
	const element = track?.elements.find((el) => el.id === ref.elementId);
	if (!element || element.type !== "text" || !element.captionChunkId) return;

	const canvasSize = editor.project.getActive().settings.canvasSize;
	if (canvasSize.width <= 0 || canvasSize.height <= 0) return;

	const rawX = Number(element.params["transform.positionX"] ?? 0);
	const rawY = Number(element.params["transform.positionY"] ?? 0);
	const rawScale = Number(element.params["transform.scaleX"] ?? 1);

	const fracX = clamp({
		value: 0.5 + rawX / canvasSize.width,
		min: 0.05,
		max: 0.95,
	});
	const fracY = clamp({
		value: 0.5 + rawY / canvasSize.height,
		min: 0.05,
		max: 0.95,
	});

	const captions = getSceneCaptionsState(editor);
	const chunkId = element.captionChunkId;
	const editSingle = useCaptionUiStore.getState().editSelectedChunkOnly;

	const currentSize =
		captions.overrides[chunkId]?.fontSize ?? captions.style.fontSize;
	const nextFontSize =
		Math.abs(rawScale - 1) > 0.01
			? clamp({
					value: Math.round(currentSize * rawScale * 10) / 10,
					min: 2.0,
					max: 14.0,
				})
			: undefined;

	if (editSingle) {
		captionActions.setChunkOverride({
			editor,
			chunkId,
			override: {
				position: { x: fracX, y: fracY },
				...(nextFontSize !== undefined ? { fontSize: nextFontSize } : {}),
			},
		});
	} else {
		captionActions.setStyleField({
			editor,
			patch: {
				position: { x: fracX, y: fracY },
				...(nextFontSize !== undefined ? { fontSize: nextFontSize } : {}),
			},
		});
	}
}
