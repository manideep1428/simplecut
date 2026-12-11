import { beforeEach, describe, expect, it } from "bun:test";
import {
	hasActiveVideoUpload,
	isEditLockedByUpload,
	isUploadBlockingStage,
	useMediaUploadStore,
} from "../upload-store";

describe("Video Bunny Upload Store & Edit Lock", () => {
	beforeEach(() => {
		useMediaUploadStore.setState({ tasks: {} });
	});

	it("marks preparing, init, uploading, and saving as edit-blocking stages", () => {
		expect(isUploadBlockingStage("preparing")).toBe(true);
		expect(isUploadBlockingStage("init")).toBe(true);
		expect(isUploadBlockingStage("uploading")).toBe(true);
		expect(isUploadBlockingStage("saving")).toBe(true);
		expect(isUploadBlockingStage("ready")).toBe(false);
		expect(isUploadBlockingStage("error")).toBe(false);
	});

	it("locks editing per project while uploading and unlocks when ready", () => {
		const store = useMediaUploadStore.getState();
		expect(hasActiveVideoUpload("proj_a")).toBe(false);

		const prepId = store.startPreparing({
			projectId: "proj_a",
			filename: "clip.mp4",
		});
		expect(hasActiveVideoUpload("proj_a")).toBe(true);
		expect(hasActiveVideoUpload("proj_b")).toBe(false);

		store.finishPreparing(prepId);
		expect(hasActiveVideoUpload("proj_a")).toBe(false);

		store.upsertTask({
			id: "med_1",
			projectId: "proj_a",
			mediaId: "med_1",
			filename: "clip.mp4",
			stage: "uploading",
			progress: 45,
			storageProvider: "bunny",
			updatedAt: Date.now(),
		});
		expect(isEditLockedByUpload(useMediaUploadStore.getState().tasks, "proj_a")).toBe(true);

		store.upsertTask({
			id: "med_1",
			projectId: "proj_a",
			mediaId: "med_1",
			filename: "clip.mp4",
			stage: "saving",
			progress: 94,
			storageProvider: "bunny",
			cdnUrl: "https://cdn.example.b-cdn.net/projects/proj_a/media/med_1/original/clip.mp4",
			updatedAt: Date.now(),
		});
		expect(hasActiveVideoUpload("proj_a")).toBe(true);

		store.upsertTask({
			id: "med_1",
			projectId: "proj_a",
			mediaId: "med_1",
			filename: "clip.mp4",
			stage: "ready",
			progress: 100,
			storageProvider: "bunny",
			cdnUrl: "https://cdn.example.b-cdn.net/projects/proj_a/media/med_1/original/clip.mp4",
			updatedAt: Date.now(),
		});
		expect(hasActiveVideoUpload("proj_a")).toBe(false);
	});
});
