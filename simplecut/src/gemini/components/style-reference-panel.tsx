"use client";

import { useEffect, useRef, useState, type Ref } from "react";
import { useMutation } from "convex/react";
import { Check, Film, Loader2, Plus, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useEditor } from "@/editor/use-editor";
import {
	analyzeOnboardingStyle,
	formatBytes,
	MAX_ONBOARDING_VIDEOS,
	toHumanOnboardingError,
	uploadOnboardingVideo,
	validateCandidateVideoFiles,
	type GeneratedUserSkillDraft,
	type OnboardingSourceVideo,
} from "@/lib/style-onboarding";
import { useGeminiChatStore } from "../chat-store";
import { focusGeminiPrompt } from "../focus";
import { nextStyleHandle, removeLearnStyleMention, type StyleMention } from "../plugin-mentions";
import { oneTimeStyle, savedStyleInput } from "../reference-style";

type Props = {
	styles: StyleMention[];
	authenticated: boolean;
	loading: boolean;
	actionRef: Ref<HTMLButtonElement>;
};

export function StyleReferencePanel({ styles, authenticated, loading, actionRef }: Props) {
	const picker = useRef<HTMLInputElement>(null);
	const request = useRef<AbortController | null>(null);
	const uploads = useRef(new WeakMap<File, OnboardingSourceVideo>());
	const [files, setFiles] = useState<File[]>([]);
	const [status, setStatus] = useState<{ label: string; progress: number }>();
	const [error, setError] = useState("");
	const [result, setResult] = useState<GeneratedUserSkillDraft>();
	const [name, setName] = useState("My Style");
	const [saving, setSaving] = useState(false);
	const saveSkill = useMutation(api.userSkills.saveGeneratedSkill);
	const handle = nextStyleHandle(name, styles);
	const videos = useEditor((editor) =>
		editor.media.getAssets().filter((a) => !a.ephemeral && a.type === "video" && a.file?.size > 0),
	);

	useEffect(() => () => request.current?.abort(), []);

	function finish(use?: "once" | "saved") {
		request.current?.abort();
		const state = useGeminiChatStore.getState();
		const text = removeLearnStyleMention(state.draftText);
		if (use && result) state.setDraftStyle(use === "once" ? oneTimeStyle(result) : null);
		state.setDraftText(use === "saved" ? `@${handle} ${text}` : text);
		focusGeminiPrompt();
	}

	function addFiles(candidates: File[]) {
		if (request.current || result) return;
		const unique = candidates.filter((file, i) =>
			![...files, ...candidates.slice(0, i)].some((other) =>
				other.name === file.name && other.size === file.size && other.lastModified === file.lastModified),
		);
		const { accepted, rejected } = validateCandidateVideoFiles(unique, files.length);
		setFiles([...files, ...accepted]);
		setError(rejected.length ? rejected.map((item) => `${item.name} — ${item.reason}`).join(" ")
			: unique.length !== candidates.length ? "That video is already selected." : "");
	}

	async function learn() {
		if (request.current || !files.length || !authenticated) return;
		const controller = new AbortController();
		request.current = controller;
		const { signal } = controller;
		setError("");
		try {
			const videos: OnboardingSourceVideo[] = [];
			for (const file of files) {
				const source = uploads.current.get(file) ?? await uploadOnboardingVideo({
					file, signal,
					onProgress: (percent) => setStatus({
						label: `Uploading video ${videos.length + 1} of ${files.length}`,
						progress: Math.round(40 * (videos.length + percent / 100) / files.length),
					}),
				});
				signal.throwIfAborted();
				uploads.current.set(file, source);
				videos.push(source);
			}
			setStatus({ label: "Reading reference videos", progress: 40 });
			const skill = await analyzeOnboardingStyle({
				videos, signal,
				onEvent(event) {
					if (event.type !== "status" || signal.aborted) return;
					setStatus({
						label: event.message,
						progress: 40 + Math.round(0.6 * (event.progress ?? 0)),
					});
				},
			});
			if (!signal.aborted) setResult(skill);
		} catch (cause) {
			if (!signal.aborted) setError(toHumanOnboardingError(cause, "Couldn’t learn this style. Try again."));
		} finally {
			if (request.current === controller) {
				request.current = null;
				setStatus(undefined);
			}
		}
	}

	async function save() {
		if (!result || !name.trim() || request.current || loading || !authenticated) return;
		const controller = new AbortController();
		request.current = controller;
		setSaving(true);
		setError("");
		try {
			await saveSkill(savedStyleInput({ result, name, handle }));
			if (controller.signal.aborted) return;
			toast.success(`Saved privately as @${handle}`);
			finish("saved");
		} catch (cause) {
			if (!controller.signal.aborted) setError(toHumanOnboardingError(cause, "Couldn’t save your style. Try again."));
		} finally {
			request.current = null;
			setSaving(false);
		}
	}

	return (
		<section
			aria-label="Style reference"
			className="scrollbar-compact mx-3 mt-3 max-h-[min(45dvh,22rem)] space-y-2.5 overflow-y-auto rounded-xl border border-border bg-muted/40 p-3 text-xs text-foreground"
			onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
			onDrop={(e) => {
				e.preventDefault();
				e.stopPropagation();
				if (authenticated) addFiles(Array.from(e.dataTransfer.files));
			}}
		>
			<div className="flex items-center gap-2">
				{result ? <Check className="size-4 text-primary-strong" /> : <Film className="size-4 text-primary-strong" />}
				<span className="font-medium">{result ? "Style ready" : "Add reference"}</span>
				<Button type="button" size="icon-xs" variant="ghost" className="ml-auto" disabled={saving}
					aria-label={status ? "Cancel style analysis" : "Close reference section"} onClick={() => finish()}>
					<X />
				</Button>
			</div>
			{loading ? <p role="status">Loading styles…</p> : !authenticated ? (
				<p role="alert">Sign in to learn a private style from a video.</p>
			) : result ? (
				<>
					<p className="leading-relaxed text-muted-foreground">{result.description}</p>
					<div className="flex flex-wrap items-center gap-2">
						<input
							className="h-8 min-w-0 flex-1 basis-32 rounded-lg border bg-background px-2.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary-strong"
							aria-label="Style name" maxLength={80} value={name} disabled={saving}
							onChange={(e) => setName(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter" && !e.nativeEvent.isComposing) {
									e.preventDefault();
									void save();
								}
							}}
						/>
						<span className="max-w-full truncate text-primary-strong">@{handle}</span>
					</div>
					<div className="flex flex-wrap justify-end gap-2">
						<Button type="button" variant="outline" disabled={saving} onClick={() => finish("once")}>Use once</Button>
						<Button type="button" disabled={saving || !name.trim()} onClick={() => void save()}>
							{saving ? "Saving…" : "Save as style"}
						</Button>
					</div>
				</>
			) : status ? (
				<div className="space-y-2" role="status">
					<p className="break-words">{status.label}</p>
					<Progress value={status.progress} aria-label="Learning style" />
				</div>
			) : (
				<>
					<p className="text-muted-foreground">Videos only · 100 MB max each · Up to {MAX_ONBOARDING_VIDEOS} clips</p>
					<input
						ref={picker} type="file" multiple accept="video/*" hidden aria-label="Select reference videos"
						onChange={(e) => {
							addFiles(Array.from(e.target.files ?? []));
							e.target.value = "";
						}}
					/>
					{files.map((file) => (
						<div key={file.name + file.size + file.lastModified} className="flex items-center gap-2">
							<Film className="size-3.5 shrink-0 text-muted-foreground" />
							<span className="min-w-0 flex-1 truncate">{file.name}</span>
							<span className="whitespace-nowrap text-muted-foreground">{formatBytes(file.size)}</span>
							<Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove ${file.name}`}
								onClick={() => { setFiles(files.filter((f) => f !== file)); setError(""); }}>
								<X />
							</Button>
						</div>
					))}
					<div className="flex flex-wrap items-center gap-2">
						{files.length < MAX_ONBOARDING_VIDEOS && (
							<>
								<Button type="button" ref={!files.length ? actionRef : undefined} variant="outline" onClick={() => picker.current?.click()}>
									{files.length ? <Plus /> : <Upload />}
									{files.length ? "Add more" : "Choose video"}
								</Button>
								{videos.length > 0 && (
									<select
										className="h-7 min-w-0 max-w-40 flex-1 rounded-lg border bg-background px-1.5"
										aria-label="Choose a project video" value=""
										onChange={(e) => {
											const video = videos.find((item) => item.id === e.target.value);
											if (video) addFiles([video.file]);
										}}
									>
										<option value="" disabled>Project videos</option>
										{videos.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
									</select>
								)}
							</>
						)}
						{files.length > 0 && (
							<Button type="button" ref={actionRef} className="ml-auto" onClick={() => void learn()}>
								{error ? "Try learning style" : "Learn style"}
							</Button>
						)}
					</div>
					<p className="text-muted-foreground">Drop a video here to learn its editing style. It stays off your timeline.</p>
				</>
			)}
			{error && <p role="alert" className="break-words text-destructive">{error}</p>}
		</section>
	);
}
