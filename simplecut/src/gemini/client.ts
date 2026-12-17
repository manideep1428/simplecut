import { bavkFetch, bavkRequest } from "@/lib/bavk-client";
import type { GeminiUploadMimeType } from "./media";
import type {
	GeminiChatRequest,
	GeminiEditEvent,
	GeminiEditRequest,
	GeminiFileInfo,
	GeminiStreamEvent,
} from "./protocol";

const FILES_ENDPOINT = "/api/gemini/files";
const FILE_CONTENT_ENDPOINT = "/api/gemini/files/content";
const CHAT_ENDPOINT = "/api/gemini/chat";
const EDIT_ENDPOINT = "/api/gemini/edit";
const POLL_INTERVAL_MS = 2_500;
// Long videos can take minutes to process after the upload finishes.
const PROCESSING_TIMEOUT_MS = 15 * 60 * 1000;

function readErrorMessage({ body }: { body: unknown }): string | null {
	return typeof body === "object" &&
		body !== null &&
		"error" in body &&
		typeof body.error === "string"
		? body.error
		: null;
}

function isFileInfo(value: unknown): value is GeminiFileInfo {
	return (
		typeof value === "object" &&
		value !== null &&
		"name" in value &&
		typeof value.name === "string" &&
		"state" in value &&
		typeof value.state === "string"
	);
}

function isStreamEvent(value: unknown): value is GeminiStreamEvent {
	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		typeof value.type === "string"
	);
}

function isEditEvent(value: unknown): value is GeminiEditEvent {
	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		typeof value.type === "string"
	);
}

async function readResponseError({
	response,
	fallback,
}: {
	response: Response;
	fallback: string;
}): Promise<string> {
	try {
		const message = readErrorMessage({ body: await response.json() });
		if (message) return message;
	} catch {
		// Not JSON: use the fallback below.
	}

	return `${fallback} (HTTP ${response.status}).`;
}

function sleep({ ms, signal }: { ms: number; signal: AbortSignal }) {
	return new Promise<void>((resolve, reject) => {
		const timer = window.setTimeout(resolve, ms);
		signal.addEventListener(
			"abort",
			() => {
				window.clearTimeout(timer);
				reject(signal.reason);
			},
			{ once: true },
		);
	});
}

/**
 * Uploads a file to the Gemini Files API through `/api/gemini/files`. Uses
 * XMLHttpRequest because fetch can't report upload progress.
 */
export async function uploadGeminiFile({
	file,
	mimeType,
	displayName,
	signal,
	onProgress,
}: {
	file: Blob;
	mimeType: GeminiUploadMimeType;
	displayName: string;
	signal: AbortSignal;
	onProgress: (progress: number) => void;
}): Promise<GeminiFileInfo> {
	const upload = await bavkRequest(FILES_ENDPOINT);
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(signal.reason);
			return;
		}

		const request = new XMLHttpRequest();
		request.open("POST", upload.url);
		upload.headers.forEach((value, name) => request.setRequestHeader(name, value));
		request.setRequestHeader("Content-Type", mimeType);
		request.setRequestHeader("X-File-Name", encodeURIComponent(displayName));
		request.responseType = "json";

		request.upload.onprogress = (event) => {
			if (event.lengthComputable) onProgress(event.loaded / event.total);
		};
		request.onload = () => {
			const body: unknown = request.response;
			if (request.status >= 200 && request.status < 300 && isFileInfo(body)) {
				resolve(body);
				return;
			}
			reject(
				new Error(
					readErrorMessage({ body }) ??
						`Upload failed (HTTP ${request.status}).`,
				),
			);
		};
		request.onerror = () =>
			reject(new Error("The upload failed. Check your connection."));
		request.onabort = () => reject(signal.reason);

		signal.addEventListener("abort", () => request.abort(), { once: true });
		request.send(file);
	});
}

/** Polls a file until the Files API has processed it. */
export async function waitForGeminiFile({
	name,
	signal,
}: {
	name: string;
	signal: AbortSignal;
}): Promise<GeminiFileInfo> {
	const deadline = Date.now() + PROCESSING_TIMEOUT_MS;

	for (;;) {
		const response = await bavkFetch(
			`${FILES_ENDPOINT}?name=${encodeURIComponent(name)}`,
			{ cache: "no-store", signal },
		);
		if (!response.ok) {
			throw new Error(
				await readResponseError({
					response,
					fallback: "Could not check the upload",
				}),
			);
		}

		const file: unknown = await response.json();
		if (!isFileInfo(file)) throw new Error("Unexpected reply from the server.");
		if (file.state === "ACTIVE") return file;
		if (file.state === "FAILED") {
			throw new Error(file.error ?? "Gemini could not process this file.");
		}
		if (Date.now() > deadline) {
			throw new Error("Gemini is taking too long to process this file.");
		}

		await sleep({ ms: POLL_INTERVAL_MS, signal });
	}
}

/** Deletes an upload that was never sent. Failures only leave it to expire. */
export async function deleteGeminiFile({ name }: { name: string }) {
	try {
		await bavkFetch(`${FILES_ENDPOINT}?name=${encodeURIComponent(name)}`, {
			method: "DELETE",
			keepalive: true,
		});
	} catch {
		// Uploads are deleted after 48 hours anyway.
	}
}

/** Calls `onData` with each `data:` payload of a server-sent event stream. */
export async function readEventStream({
	body,
	onData,
	idleTimeoutMs,
}: {
	body: ReadableStream<Uint8Array>;
	onData: (data: unknown) => void;
	/** Fails the read when nothing, keep-alives included, arrives for this long. */
	idleTimeoutMs?: number;
}): Promise<void> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";

	for (;;) {
		const { done, value } = await readChunk(reader, idleTimeoutMs);
		buffer += decoder.decode(value, { stream: !done });

		let match = /\r?\n\r?\n/.exec(buffer);
		while (match) {
			const frame = buffer.slice(0, match.index);
			buffer = buffer.slice(match.index + match[0].length);
			match = /\r?\n\r?\n/.exec(buffer);

			// Lines starting with ":" are keep-alive comments.
			for (const line of frame.split(/\r?\n/)) {
				if (!line.startsWith("data: ")) continue;
				onData(JSON.parse(line.slice("data: ".length)));
			}
		}

		if (done) return;
	}
}

// A connection that dies silently, for example while the tab sleeps, never ends
// its read. The server sends keep-alives, so a long silence means it is gone.
function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>, idleTimeoutMs?: number) {
	if (!idleTimeoutMs) return reader.read();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const idle = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			reject(new Error("The live connection stopped responding."));
			void reader.cancel().catch(() => {});
		}, idleTimeoutMs);
	});
	return Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
}

async function postEventStream({
	url,
	body,
	signal,
	fallback,
}: {
	url: string;
	body: unknown;
	signal: AbortSignal;
	fallback: string;
}): Promise<ReadableStream<Uint8Array>> {
	const response = await bavkFetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		signal,
	});

	if (!response.ok || !response.body) {
		throw new Error(await readResponseError({ response, fallback }));
	}
	return response.body;
}

/** Sends a chat turn and calls `onEvent` for each streamed event. */
export async function streamGeminiChat({
	body,
	signal,
	onEvent,
}: {
	body: GeminiChatRequest;
	signal: AbortSignal;
	onEvent: (event: GeminiStreamEvent) => void;
}): Promise<void> {
	const stream = await postEventStream({
		url: CHAT_ENDPOINT,
		body,
		signal,
		fallback: "Gemini request failed",
	});
	await readEventStream({
		body: stream,
		onData: (data) => {
			if (isStreamEvent(data)) onEvent(data);
		},
	});
}

/** Asks Gemini to edit a picked element and calls `onEvent` with progress. */
export async function streamGeminiEdit({
	body,
	signal,
	onEvent,
}: {
	body: GeminiEditRequest;
	signal: AbortSignal;
	onEvent: (event: GeminiEditEvent) => void;
}): Promise<void> {
	const stream = await postEventStream({
		url: EDIT_ENDPOINT,
		body,
		signal,
		fallback: "The edit request failed",
	});
	await readEventStream({
		body: stream,
		onData: (data) => {
			if (isEditEvent(data)) onEvent(data);
		},
	});
}

/** Downloads a file Gemini generated, through `/api/gemini/files/content`. */
export async function downloadGeminiFile({
	name,
	signal,
	onProgress,
}: {
	name: string;
	signal: AbortSignal;
	onProgress: (progress: number) => void;
}): Promise<Blob> {
	const response = await bavkFetch(
		`${FILE_CONTENT_ENDPOINT}?name=${encodeURIComponent(name)}`,
		{ cache: "no-store", signal },
	);
	if (!response.ok || !response.body) {
		throw new Error(
			await readResponseError({
				response,
				fallback: "Could not download the result",
			}),
		);
	}

	const type = response.headers.get("content-type") ?? "";
	const total = Number(response.headers.get("content-length")) || 0;
	const reader = response.body.getReader();
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let received = 0;

	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		received += value.byteLength;
		if (total > 0) onProgress(Math.min(1, received / total));
	}

	return new Blob(chunks, { type });
}

/** Turns base64 from the server into a Blob. */
export function base64ToBlob({
	data,
	mimeType,
}: {
	data: string;
	mimeType: string;
}): Blob {
	const binary = atob(data);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) {
		bytes[index] = binary.charCodeAt(index);
	}
	return new Blob([bytes], { type: mimeType });
}
