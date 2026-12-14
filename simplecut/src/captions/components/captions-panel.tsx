"use client";

import { bavkFetch } from "@/lib/bavk-client";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/editor-ui/button";
import { Input } from "@/components/editor-ui/input";
import { Label } from "@/components/editor-ui/label";
import { Progress } from "@/components/editor-ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/editor-ui/select";
import { Slider } from "@/components/editor-ui/slider";
import { Spinner } from "@/components/editor-ui/spinner";
import { Switch } from "@/components/editor-ui/switch";
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "@/components/editor-ui/tabs";
import {
	Section,
	SectionContent,
	SectionField,
	SectionFields,
} from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { extractTimelineAudio } from "@/media/mediabunny";
import { TRANSCRIPTION_LANGUAGES } from "@/transcription/supported-languages";
import { generateUUID } from "@/utils/id";
import { mediaTimeFromSeconds } from "@/wasm";
import {
	captionActions,
	createDefaultCaptionsState,
} from "@/captions/commands";
import { FontPicker } from "@/components/editor-ui/font-picker";
import { ensureCaptionFontsLoaded } from "@/captions/fonts";
import { groupTranscriptWords } from "@/captions/grouping";
import { CAPTION_PRESETS } from "@/captions/presets";
import { DEFAULT_MULTI_COLOR_PALETTE } from "@/captions/canvas-render";
import {
	fetchProxyAsFile,
	uploadMediaToCloudAndStartJobs,
} from "@/captions/proxy-cache";
import { useCaptionUiStore } from "@/captions/sync-preview";
import type {
	CaptionAnimation,
	CaptionHighlightMode,
	CaptionTranscript,
	TranscriptWord,
} from "@/captions/types";

type PipelineStep =
	| { status: "idle" }
	| { status: "running"; label: string; progress: number };

export function CaptionsStudio({
	selectedLanguage,
	onLanguageChange,
}: {
	selectedLanguage: string;
	onLanguageChange: (value: string) => void;
}) {
	const editor = useEditor();
	const activeScene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const activeProject = useEditor((e) => e.project.getActiveOrNull());
	const selectedElements = useEditor((e) => e.selection.getSelectedElements());
	const mediaAssets = useEditor((e) => e.media.getAssets());

	const [pipeline, setPipeline] = useState<PipelineStep>({ status: "idle" });
	const [editingWordId, setEditingWordId] = useState<string | null>(null);
	const [editingDraft, setEditingDraft] = useState("");
	const editSingle = useCaptionUiStore((s) => s.editSelectedChunkOnly);
	const setEditSingle = useCaptionUiStore((s) => s.setEditSelectedChunkOnly);

	useEffect(() => {
		void ensureCaptionFontsLoaded();
	}, []);

	const captionsState = activeScene?.captions ?? createDefaultCaptionsState();
	const { transcript, style, overrides, hiddenChunkIds } = captionsState;

	const selectedCaptionChunkId = useMemo(() => {
		if (selectedElements.length !== 1) return null;
		const ref = selectedElements[0]!;
		const track = activeScene?.tracks.overlay.find((t) => t.id === ref.trackId);
		const el = track?.elements.find((e) => e.id === ref.elementId);
		return el?.type === "text" ? (el.captionChunkId ?? null) : null;
	}, [selectedElements, activeScene]);

	const activeChunkOverride = selectedCaptionChunkId
		? overrides[selectedCaptionChunkId]
		: undefined;

	const effectiveStyle = useMemo(
		() => ({
			...style,
			...(editSingle && activeChunkOverride ? activeChunkOverride : {}),
		}),
		[style, editSingle, activeChunkOverride],
	);

	const chunks = useMemo(() => {
		if (!transcript) return [];
		return groupTranscriptWords({
			words: transcript.words,
			wordsPerCaption: style.wordsPerCaption,
			hiddenChunkIds,
		});
	}, [transcript, style.wordsPerCaption, hiddenChunkIds]);

	const handleGenerateCaptions = async () => {
		if (!activeProject || !activeScene) {
			toast.error("Open a project with a video or audio clip first.");
			return;
		}

		setPipeline({
			status: "running",
			label: "Preparing proxy & mono audio...",
			progress: 15,
		});

		try {
			const primaryVideoAsset = mediaAssets.find((a) => a.type === "video");

			// If we have a video asset that hasn't been uploaded to Bunny/cloud yet,
			// upload it via server-issued credentials in the background for proxy playback.
			if (primaryVideoAsset && !primaryVideoAsset.proxyUrl && !primaryVideoAsset.storageKey) {
				void uploadMediaToCloudAndStartJobs({
					projectId: activeProject.metadata.id,
					mediaId: primaryVideoAsset.id,
					file: primaryVideoAsset.file,
					autoTranscribe: false,
					onProgress: (state) => {
						if (state.proxyUrl) {
							primaryVideoAsset.proxyUrl = state.proxyUrl;
							void fetchProxyAsFile({
								url: state.proxyUrl,
								filename: `proxy_${primaryVideoAsset.name}`,
							}).catch(() => {});
						}
					},
				})
					.then((res) => {
						primaryVideoAsset.storageKey = res.objectKey;
						primaryVideoAsset.originalUrl = res.cdnUrl;
						primaryVideoAsset.mediaJobId = res.jobId;
						if (res.proxyUrl) primaryVideoAsset.proxyUrl = res.proxyUrl;
						if (res.audioUrl) primaryVideoAsset.audioUrl = res.audioUrl;
						if (res.audioKey) primaryVideoAsset.audioKey = res.audioKey;
					})
					.catch(() => {
						// Cloud proxy upload is optional when working offline in OPFS
					});
			}

			setPipeline({
				status: "running",
				label: "Extracting compact 16 kHz mono audio...",
				progress: 35,
			});

			const audioBlob = await extractTimelineAudio({
				tracks: activeScene.tracks,
				mediaAssets,
				totalDuration: editor.timeline.getTotalDuration(),
			});

			setPipeline({
				status: "running",
				label: "Transcribing audio...",
				progress: 68,
			});

			const formData = new FormData();
			formData.append(
				"audio",
				new File([audioBlob], "speech_audio.wav", { type: "audio/wav" }),
			);
			formData.append("language", selectedLanguage || "auto");

			const res = await bavkFetch("/api/captions/transcribe", {
				method: "POST",
				body: formData,
			});

			const data = (await res.json()) as {
				success?: boolean;
				error?: string;
				language?: string;
				words?: TranscriptWord[];
				durationSeconds?: number;
				notice?: string;
			};

			if (!res.ok || !data.success || !data.words?.length) {
				throw new Error(data.error || "Transcription returned no words.");
			}

			const nextTranscript: CaptionTranscript = {
				id: `tr_${generateUUID().slice(0, 10)}`,
				mediaId: primaryVideoAsset?.id,
				language: data.language || selectedLanguage,
				durationSeconds: data.durationSeconds,
				words: data.words,
				createdAt: new Date().toISOString(),
			};

			captionActions.setTranscript({
				editor,
				transcript: nextTranscript,
			});

			if (data.notice) {
				toast.info(data.notice);
			} else {
				toast.success(`Generated ${data.words.length} word-timed captions`);
			}
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to generate captions",
			);
		} finally {
			setPipeline({ status: "idle" });
		}
	};

	const updateColorOrField = (field: string, value: unknown) => {
		if (editSingle && selectedCaptionChunkId) {
			captionActions.setChunkOverride({
				editor,
				chunkId: selectedCaptionChunkId,
				override: { [field]: value },
			});
			return;
		}
		captionActions.setStyleField({
			editor,
			patch: { [field]: value },
		});
	};

	const setPositionPreset = (preset: "top" | "middle" | "bottom") => {
		const y = preset === "top" ? 0.16 : preset === "middle" ? 0.5 : 0.78;
		captionActions.moveCaption({
			editor,
			x: 0.5,
			y,
			chunkId:
				editSingle && selectedCaptionChunkId
					? selectedCaptionChunkId
					: undefined,
		});
	};

	return (
		<div className="flex flex-col gap-3">
			{/* Generate Captions + Language */}
			<Section showTopBorder={false} showBottomBorder>
				<SectionContent className="flex flex-col gap-3 pt-1">
					<SectionFields>
						<SectionField label="Language">
							<Select
								value={selectedLanguage}
								onValueChange={onLanguageChange}
							>
								<SelectTrigger>
									<SelectValue placeholder="Auto detect" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="auto">Auto detect (85+ languages)</SelectItem>
									{TRANSCRIPTION_LANGUAGES.map((lang) => (
										<SelectItem key={lang.code} value={lang.code}>
											{lang.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</SectionField>
					</SectionFields>

					<Button
						type="button"
						className="w-full"
						onClick={handleGenerateCaptions}
						disabled={pipeline.status === "running"}
					>
						{pipeline.status === "running" && <Spinner className="mr-2" />}
						{pipeline.status === "running"
							? pipeline.label
							: transcript
								? "Regenerate Captions"
								: "Generate Captions"}
					</Button>

					{pipeline.status === "running" ? (
						<Progress value={pipeline.progress} className="h-1.5" />
					) : null}
				</SectionContent>
			</Section>

			{/* Style & Transcript Editor */}
			<Tabs defaultValue="style" className="w-full px-3 pb-4">
				<TabsList className="grid w-full grid-cols-2">
					<TabsTrigger value="style">Style & Presets</TabsTrigger>
					<TabsTrigger value="transcript">
						Transcript{transcript ? ` (${transcript.words.length})` : ""}
					</TabsTrigger>
				</TabsList>

				<TabsContent value="style" className="mt-3 flex flex-col gap-4">
					{selectedCaptionChunkId ? (
						<div className="bg-muted/50 flex items-center justify-between rounded-md border px-2.5 py-2">
							<span className="text-xs font-medium">
								Edit selected caption only
							</span>
							<Switch
								checked={editSingle}
								onCheckedChange={setEditSingle}
							/>
						</div>
					) : null}

					{/* Live Preset Picker */}
					<div>
						<Label className="text-muted-foreground mb-2 block text-xs">
							Presets
						</Label>
						<div className="grid grid-cols-2 gap-2">
							{CAPTION_PRESETS.map((preset) => {
								const active = style.presetId === preset.id;
								const s = preset.style;
								return (
									<button
										key={preset.id}
										type="button"
										onClick={() =>
											captionActions.applyPreset({
												editor,
												presetId: preset.id,
											})
										}
										className={`flex flex-col items-center justify-center rounded-md border p-2.5 text-center transition ${
											active
												? "border-primary bg-primary/10"
												: "border-border bg-muted/20 hover:bg-muted/50"
										}`}
									>
										<div
											className="mb-1 flex h-8 w-full items-center justify-center overflow-hidden rounded bg-zinc-900/90 px-1.5"
											style={{
												fontFamily: `"${s.fontFamily}", sans-serif`,
												fontWeight: s.fontWeight,
												fontSize: "13px",
												textTransform: s.uppercase ? "uppercase" : "none",
												color: s.textColor,
												textShadow: s.outlineWidth
													? `-1px -1px 0 ${s.outlineColor}, 1px -1px 0 ${s.outlineColor}, -1px 1px 0 ${s.outlineColor}, 1px 1px 0 ${s.outlineColor}`
													: undefined,
											}}
										>
											<span>LIVE&nbsp;</span>
											<span style={{ color: s.highlightColor }}>TEXT</span>
										</div>
										<span className="text-xs font-medium">{preset.name}</span>
									</button>
								);
							})}
						</div>
					</div>

					{/* Font & Uppercase */}
					<div className="grid grid-cols-2 gap-2">
						<div className="flex flex-col gap-1">
							<Label className="text-xs">Font</Label>
							<FontPicker
								defaultValue={effectiveStyle.fontFamily}
								defaultTab="captions"
								previewText={chunks[0]?.text || "Sample Caption • 123"}
								title="Select Caption Font Family"
								description="Hover a font to preview it, then click to apply to captions."
								onValueChange={(value) => {
									if (editSingle && selectedCaptionChunkId) {
										captionActions.setChunkOverride({
											editor,
											chunkId: selectedCaptionChunkId,
											override: { fontFamily: value },
										});
										return;
									}
									captionActions.setStyleField({
										editor,
										patch: { fontFamily: value },
									});
								}}
							/>
						</div>

						<div className="flex flex-col gap-1">
							<Label className="text-xs">Animation</Label>
							<Select
								value={style.animation}
								onValueChange={(value) =>
									captionActions.setStyleField({
										editor,
										patch: { animation: value as CaptionAnimation },
									})
								}
							>
								<SelectTrigger className="h-8 text-xs">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="none">None</SelectItem>
									<SelectItem value="fade">Fade</SelectItem>
									<SelectItem value="pop">Pop</SelectItem>
									<SelectItem value="bounce">Bounce</SelectItem>
									<SelectItem value="slide-up">Slide Up</SelectItem>
								</SelectContent>
							</Select>
						</div>
					</div>

					{/* Highlight Mode & Uppercase */}
					<div className="grid grid-cols-2 gap-2 items-end">
						<div className="flex flex-col gap-1">
							<Label className="text-xs">Highlight Mode</Label>
							<Select
								value={style.highlightMode}
								onValueChange={(value) =>
									captionActions.setStyleField({
										editor,
										patch: {
											highlightMode: value as CaptionHighlightMode,
										},
									})
								}
							>
								<SelectTrigger className="h-8 text-xs">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="none">None</SelectItem>
									<SelectItem value="active-word">Active Word</SelectItem>
									<SelectItem value="karaoke-sweep">Karaoke Sweep</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="flex items-center justify-between rounded-md border px-2.5 h-8">
							<span className="text-xs">ALL CAPS</span>
							<Switch
								checked={style.uppercase}
								onCheckedChange={(checked) =>
									captionActions.setStyleField({
										editor,
										patch: { uppercase: checked },
									})
								}
							/>
						</div>
					</div>

					{/* Colors */}
					<div className="grid grid-cols-3 gap-2">
						<label className="flex flex-col gap-1 text-xs">
							<span>Text</span>
							<input
								type="color"
								value={effectiveStyle.textColor.slice(0, 7)}
								onChange={(e) => updateColorOrField("textColor", e.target.value)}
								className="h-8 w-full cursor-pointer rounded border bg-transparent p-0.5"
							/>
						</label>
						<label className="flex flex-col gap-1 text-xs">
							<span>Highlight</span>
							<input
								type="color"
								value={effectiveStyle.highlightColor.slice(0, 7)}
								onChange={(e) =>
									updateColorOrField("highlightColor", e.target.value)
								}
								className="h-8 w-full cursor-pointer rounded border bg-transparent p-0.5"
							/>
						</label>
						<label className="flex flex-col gap-1 text-xs">
							<span>Outline</span>
							<input
								type="color"
								value={effectiveStyle.outlineColor.slice(0, 7)}
								onChange={(e) =>
									updateColorOrField("outlineColor", e.target.value)
								}
								className="h-8 w-full cursor-pointer rounded border bg-transparent p-0.5"
							/>
						</label>
					</div>

					{/* Multi-Color Word Palette */}
					<div className="flex flex-col gap-2 rounded-md border p-2.5">
						<div className="flex items-center justify-between">
							<span className="text-xs font-medium">Multi-Color Words</span>
							<Switch
								checked={Boolean(effectiveStyle.multiColorWords)}
								onCheckedChange={(checked) => {
									updateColorOrField("multiColorWords", checked);
									if (
										checked &&
										(!effectiveStyle.rotatingHighlightColors ||
											effectiveStyle.rotatingHighlightColors.length < 2)
									) {
										updateColorOrField("rotatingHighlightColors", [
											...DEFAULT_MULTI_COLOR_PALETTE,
										]);
									}
								}}
							/>
						</div>
						{effectiveStyle.multiColorWords && (
							<div className="grid grid-cols-5 gap-1.5">
								{(effectiveStyle.rotatingHighlightColors?.length
									? effectiveStyle.rotatingHighlightColors
									: [...DEFAULT_MULTI_COLOR_PALETTE]
								)
									.slice(0, 5)
									.map((swatch, idx) => (
										<input
											key={idx}
											type="color"
											aria-label={`Palette color ${idx + 1}`}
											value={swatch.slice(0, 7)}
											onChange={(e) => {
												const base = [
													...(effectiveStyle.rotatingHighlightColors?.length
														? effectiveStyle.rotatingHighlightColors
														: [...DEFAULT_MULTI_COLOR_PALETTE]),
												];
												base[idx] = e.target.value;
												updateColorOrField("rotatingHighlightColors", base);
											}}
											className="h-7 w-full cursor-pointer rounded border bg-transparent p-0.5"
										/>
									))}
							</div>
						)}
					</div>

					{/* Sliders: Size, Outline, Words Per Caption */}
					<div className="flex flex-col gap-3">
						<div className="flex flex-col gap-1.5">
							<div className="flex justify-between text-xs">
								<span>Font Size</span>
								<span className="text-muted-foreground tabular-nums">
									{effectiveStyle.fontSize.toFixed(1)}%
								</span>
							</div>
							<Slider
								min={2.5}
								max={12}
								step={0.1}
								value={[effectiveStyle.fontSize]}
								onValueChange={([v]) =>
									v !== undefined && updateColorOrField("fontSize", v)
								}
							/>
						</div>

						<div className="flex flex-col gap-1.5">
							<div className="flex justify-between text-xs">
								<span>Outline Width</span>
								<span className="text-muted-foreground tabular-nums">
									{style.outlineWidth}
								</span>
							</div>
							<Slider
								min={0}
								max={25}
								step={1}
								value={[style.outlineWidth]}
								onValueChange={([v]) =>
									v !== undefined &&
									captionActions.setStyleField({
										editor,
										patch: { outlineWidth: v },
									})
								}
							/>
						</div>

						<div className="flex flex-col gap-1.5">
							<div className="flex justify-between text-xs">
								<span>Words Per Caption</span>
								<span className="text-muted-foreground tabular-nums">
									{style.wordsPerCaption}
								</span>
							</div>
							<Slider
								min={1}
								max={8}
								step={1}
								value={[style.wordsPerCaption]}
								onValueChange={([v]) =>
									v !== undefined &&
									captionActions.regroupWords({
										editor,
										wordsPerCaption: v,
									})
								}
							/>
						</div>
					</div>

					{/* Position Presets */}
					<div className="flex flex-col gap-1.5">
						<Label className="text-xs">Position (Safe Area)</Label>
						<div className="grid grid-cols-3 gap-1.5">
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => setPositionPreset("top")}
							>
								Top
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => setPositionPreset("middle")}
							>
								Middle
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => setPositionPreset("bottom")}
							>
								Bottom
							</Button>
						</div>
					</div>

					{/* Background Box */}
					<div className="flex items-center justify-between rounded-md border px-2.5 py-2">
						<span className="text-xs font-medium">Background Box</span>
						<Switch
							checked={style.backgroundBox.enabled}
							onCheckedChange={(checked) =>
								captionActions.setStyleField({
									editor,
									patch: {
										backgroundBox: {
											...style.backgroundBox,
											enabled: checked,
										},
									},
								})
							}
						/>
					</div>
				</TabsContent>

				<TabsContent value="transcript" className="mt-3 flex flex-col gap-2">
					{!transcript || chunks.length === 0 ? (
						<p className="text-muted-foreground py-6 text-center text-xs">
							Generate captions above to edit individual words while preserving exact timings.
						</p>
					) : (
						<div className="flex max-h-[420px] flex-col gap-2 overflow-y-auto pr-1">
							{chunks.map((chunk) => (
								<div
									key={chunk.id}
									className="bg-muted/30 rounded-md border p-2"
								>
									<button
										type="button"
										onClick={() =>
											editor.playback.seek({
												time: mediaTimeFromSeconds({
													seconds: chunk.startTime,
												}),
											})
										}
										className="text-muted-foreground hover:text-foreground mb-1 text-[10px] font-mono"
									>
										{chunk.startTime.toFixed(2)}s – {chunk.endTime.toFixed(2)}s
									</button>
									<div className="flex flex-wrap gap-1">
										{chunk.words.map((word) =>
											editingWordId === word.id ? (
												<Input
													key={word.id}
													autoFocus
													value={editingDraft}
													onChange={(e) => setEditingDraft(e.target.value)}
													onBlur={() => {
														captionActions.editWord({
															editor,
															wordId: word.id,
															newText: editingDraft,
														});
														setEditingWordId(null);
													}}
													onKeyDown={(e) => {
														if (e.key === "Enter") {
															captionActions.editWord({
																editor,
																wordId: word.id,
																newText: editingDraft,
															});
															setEditingWordId(null);
														} else if (e.key === "Escape") {
															setEditingWordId(null);
														}
													}}
													className="h-6 w-24 px-1.5 text-xs"
												/>
											) : (
												<button
													key={word.id}
													type="button"
													onClick={() => {
														setEditingWordId(word.id);
														setEditingDraft(word.text);
													}}
													title={`${word.start.toFixed(2)}s – ${word.end.toFixed(2)}s (click to edit)`}
													className="hover:bg-primary/20 rounded bg-background/70 px-1.5 py-0.5 text-xs border transition"
												>
													{word.text}
												</button>
											),
										)}
									</div>
								</div>
							))}
						</div>
					)}
				</TabsContent>
			</Tabs>
		</div>
	);
}
