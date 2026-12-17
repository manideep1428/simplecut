import type { GeminiAttachment } from "./chat-store";

// Files stay in memory for the current project. Persist only the upload handle.
export const attachedFileObjects = new Map<string, File>();

export function attachmentPreviewPath(attachment: GeminiAttachment) {
	if (!attachment.fileName || attachment.status !== "ready") return;
	return "/api/gemini/files/content?source=upload&name=" + encodeURIComponent(attachment.fileName);
}

export function attachmentLabel(name: string, fallback: string) {
	const parts = /^(.+)\.([a-z0-9]{1,5})$/i.exec(name);
	return { title: parts?.[1] ?? name, extension: (parts?.[2] ?? fallback).toUpperCase() };
}

export function waveformPeaks(samples: Float32Array, count = 38) {
	const levels = Array.from({ length: count }, (_, i) => {
		const first = Math.floor(i * samples.length / count);
		const end = Math.floor((i + 1) * samples.length / count);
		let energy = 0;
		for (let j = first; j < end; j++) energy += samples[j] ** 2;
		return Math.sqrt(energy / Math.max(1, end - first));
	});
	const peak = Math.max(0.0001, ...levels);
	return levels.map(level => Math.round(2 + 18 * level / peak));
}

const waves = new WeakMap<Blob, Promise<number[]>>();
export function attachmentWaveform(file: Blob, duration?: number) {
	// Keep playback available even when a full PCM decode would be expensive.
	if (file.size > 18 * 1024 * 1024 || !duration || duration > 600 ||
		typeof OfflineAudioContext === "undefined") return;
	let wave = waves.get(file);
	if (!wave) {
		wave = file.arrayBuffer().then(async bytes => {
			const ctx = new OfflineAudioContext(1, 1, 8000);
			const decoded = await ctx.decodeAudioData(bytes);
			return waveformPeaks(decoded.getChannelData(0));
		});
		waves.set(file, wave);
	}
	return wave;
}
