import type { CaptionChunk, TranscriptWord } from "./types";

const DEFAULT_MAX_PAUSE_SECONDS = 0.65;
const MIN_CHUNK_DURATION_SECONDS = 0.15;
const SENTENCE_END_PATTERN = /[.!?]["')\]]*$/;

export function clampWordsPerCaption(value: number): number {
	return Math.max(1, Math.min(8, Math.round(value)));
}

/**
 * Pure word-to-caption grouping. Reads the immutable word-level transcript and
 * groups words into chunks using `wordsPerCaption`, breaking early on long pauses
 * or sentence endings. Never mutates or re-runs transcription.
 */
export function groupTranscriptWords({
	words,
	wordsPerCaption,
	maxPauseSeconds = DEFAULT_MAX_PAUSE_SECONDS,
	hiddenChunkIds = [],
}: {
	words: TranscriptWord[];
	wordsPerCaption: number;
	maxPauseSeconds?: number;
	hiddenChunkIds?: string[];
}): CaptionChunk[] {
	if (words.length === 0) return [];

	const maxWords = clampWordsPerCaption(wordsPerCaption);
	const hidden = new Set(hiddenChunkIds);
	const rawGroups: TranscriptWord[][] = [];
	let currentGroup: TranscriptWord[] = [];

	for (let i = 0; i < words.length; i++) {
		const word = words[i]!;
		if (!word.text.trim()) continue;

		currentGroup.push(word);

		const nextWord = words[i + 1];
		const reachedLimit = currentGroup.length >= maxWords;
		const endsSentence = SENTENCE_END_PATTERN.test(word.text.trim());
		const hasLongPause =
			nextWord !== undefined && nextWord.start - word.end >= maxPauseSeconds;

		if (reachedLimit || endsSentence || hasLongPause || !nextWord) {
			rawGroups.push(currentGroup);
			currentGroup = [];
		}
	}

	if (currentGroup.length > 0) {
		rawGroups.push(currentGroup);
	}

	const chunks: CaptionChunk[] = [];
	let previousEnd = 0;

	for (let idx = 0; idx < rawGroups.length; idx++) {
		const group = rawGroups[idx]!;
		const first = group[0]!;
		const last = group[group.length - 1]!;
		const startTime = Math.max(previousEnd, first.start);
		const endTime = Math.max(startTime + MIN_CHUNK_DURATION_SECONDS, last.end);
		previousEnd = endTime;

		const id = `cap_${first.id}_${group.length}`;
		if (hidden.has(id)) continue;

		chunks.push({
			id,
			index: idx,
			startTime,
			endTime,
			wordIds: group.map((w) => w.id),
			words: group,
			text: group.map((w) => w.text.trim()).join(" "),
		});
	}

	return chunks;
}
