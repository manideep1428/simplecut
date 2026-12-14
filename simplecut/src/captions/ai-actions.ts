import { bavkFetch } from "@/lib/bavk-client";
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { captionActions, getSceneCaptionsState } from "./commands";
import type { CaptionStyle } from "./types";

export type CaptionAiAction =
	| { type: "applyPreset"; presetId: string }
	| { type: "setStyleField"; field: string; value: unknown }
	| { type: "regroupWords"; wordsPerCaption: number }
	| { type: "moveCaption"; x: number; y: number; chunkId?: string }
	| { type: "editWord"; wordId?: string; index?: number; newText: string };

const CAPTION_AI_PROMPT_PATTERN =
	/\b(caption|captions|subtitle|subtitles|hormozi|mr\s*beast|mrbeast|karaoke|tiktok|neon|podcast|talking\s*head|vlog|scrapbook|aesthetic|cinematic|storytelling|kinetic|documentary|safe[\s-]*zone|mobile[\s-]*safe|retention|words?\s+at\s+a\s+time|words?\s+per\s+caption|move\s+(the\s+)?captions?|make\s+(them|it|captions?)\s+(bigger|smaller|yellow|white|red|blue|green|pink|cyan|purple|orange|bold|uppercase|colou?rful)|multi[\s-]*(?:colou?rs?|clors?|hue)|multiple\s+(?:colou?rs?|clors?)|rainbow|colou?rful|different\s+(?:colou?rs?|clors?)|colou?rs?|clors?|palette|font|outline|highlight)\b/i;

export function isCaptionStylePrompt(prompt: string): boolean {
	const trimmed = prompt.trim();
	if (!trimmed) return false;
	// Avoid hijacking "generate captions" / "transcribe audio" which trigger transcription
	if (
		/\b(generate|create|add|transcribe)\s+(auto\s+)?(captions?|subtitles?)\b/i.test(
			trimmed,
		)
	) {
		return false;
	}
	return CAPTION_AI_PROMPT_PATTERN.test(trimmed);
}

/**
 * Executes structured caption actions through EditorCore's CommandManager
 * so every AI style/layout/word edit can be undone with one click or Ctrl+Z.
 */
export function executeCaptionAiActions({
	editor,
	actions,
}: {
	editor: EditorCore;
	actions: CaptionAiAction[];
}): string[] {
	const appliedDescriptions: string[] = [];
	const state = getSceneCaptionsState(editor);

	for (const action of actions) {
		switch (action.type) {
			case "applyPreset": {
				const ok = captionActions.applyPreset({
					editor,
					presetId: action.presetId,
				});
				if (ok) {
					appliedDescriptions.push(`Applied **${action.presetId}** preset`);
				}
				break;
			}
			case "setStyleField": {
				const patch = {
					[action.field]: action.value,
				} as Partial<CaptionStyle>;
				captionActions.setStyleField({ editor, patch });
				appliedDescriptions.push(
					`Set \`${action.field}\` to \`${JSON.stringify(action.value)}\``,
				);
				break;
			}
			case "regroupWords": {
				captionActions.regroupWords({
					editor,
					wordsPerCaption: action.wordsPerCaption,
				});
				appliedDescriptions.push(
					`Grouped captions to **${action.wordsPerCaption}** word(s) at a time`,
				);
				break;
			}
			case "moveCaption": {
				captionActions.moveCaption({
					editor,
					x: action.x,
					y: action.y,
					chunkId: action.chunkId,
				});
				appliedDescriptions.push(
					`Moved captions to (${Math.round(action.x * 100)}%, ${Math.round(action.y * 100)}%)`,
				);
				break;
			}
			case "editWord": {
				const targetWord = action.wordId
					? state.transcript?.words.find((w) => w.id === action.wordId)
					: action.index !== undefined
						? state.transcript?.words[action.index]
						: undefined;
				if (targetWord) {
					captionActions.editWord({
						editor,
						wordId: targetWord.id,
						newText: action.newText,
					});
					appliedDescriptions.push(
						`Updated word "${targetWord.text}" → "${action.newText}"`,
					);
				}
				break;
			}
		}
	}

	return appliedDescriptions;
}

export async function runCaptionAiEditTurn({
	editor,
	prompt,
}: {
	editor: EditorCore;
	prompt: string;
}): Promise<{ summary: string; applied: string[] }> {
	const currentStyle = getSceneCaptionsState(editor).style;
	const res = await bavkFetch("/api/captions/ai-actions", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ prompt, currentStyle }),
	});
	if (!res.ok) {
		throw new Error(`Caption AI failed (${res.status})`);
	}

	const data = (await res.json()) as {
		summary?: string;
		actions?: CaptionAiAction[];
	};
	const actions = data.actions ?? [];
	const applied = executeCaptionAiActions({ editor, actions });

	if (applied.length > 0) {
		toast.success(data.summary || "Captions updated", {
			action: {
				label: "Undo",
				onClick: () => {
					for (let i = 0; i < applied.length; i++) {
						editor.command.undo();
					}
				},
			},
		});
	}

	return {
		summary: data.summary || "No caption changes matched.",
		applied,
	};
}
