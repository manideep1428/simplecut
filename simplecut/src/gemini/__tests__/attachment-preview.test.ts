import { expect, test } from "bun:test";
import { attachmentLabel, attachmentPreviewPath, waveformPeaks } from "../attachment-preview";
import { analysisSubject } from "../chat-turn";
import { getGeminiLimitError, resolveGeminiMediaType } from "../media";
import type { GeminiAttachment } from "../chat-store";

const photo: GeminiAttachment = {
	id: "photo", name: "Look.JPG", kind: "image", mimeType: "image/jpeg", status: "ready",
	sizeBytes: 512, progress: 1, fileName: "files/example", sourceKey: "photo",
};

test("image attachments work from local files and restored project assets", () => {
	for (const mimeType of ["image/jpeg", ""]) {
		expect(resolveGeminiMediaType({ fileName: photo.name, mimeType })).toEqual({
			kind: "image", mimeType: "image/jpeg",
		});
	}
	expect(resolveGeminiMediaType({ fileName: "portrait.webp", mimeType: "" })?.kind).toBe("image");
	expect(resolveGeminiMediaType({ fileName: "unknown.svg", mimeType: "image/svg+xml" })).toBeNull();
	expect(getGeminiLimitError({ kind: "image", sizeBytes: 0 })).toContain("empty");
	expect(analysisSubject({ id: "u", role: "user", text: "", attachments: [photo] })).toBe("image");
});

test("preview links use the authenticated upload route only after upload", () => {
	expect(attachmentPreviewPath(photo)).toBe("/api/gemini/files/content?source=upload&name=files%2Fexample");
	expect(attachmentPreviewPath({ ...photo, status: "processing" })).toBeUndefined();
	expect(attachmentPreviewPath({ ...photo, fileName: undefined })).toBeUndefined();
});

test("video labels separate the extension and waveform bars represent the sound", () => {
	expect(attachmentLabel("Gym.Motion-15s.mp4", "video")).toEqual({ title: "Gym.Motion-15s", extension: "MP4" });
	expect(attachmentLabel("No extension", "video").extension).toBe("VIDEO");
	expect(waveformPeaks(Float32Array.of(0, 0, 1, -1, -0.5, 0.5), 3)).toEqual([2, 20, 11]);
	expect(waveformPeaks(new Float32Array(0))).toEqual(Array(38).fill(2));
});
