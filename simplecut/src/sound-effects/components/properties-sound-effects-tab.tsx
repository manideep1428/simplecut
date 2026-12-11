"use client";

import { useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import type { TimelineElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { SoundEffectsBrowser } from "./sound-effects-browser";

export function PropertiesSoundEffectsTab({
	element,
}: {
	element?: TimelineElement;
}) {
	const currentTime = useEditor((e) => e.playback.getCurrentTime());
	const [placementMode, setPlacementMode] = useState<"playhead" | "clip-start">(
		element ? "playhead" : "playhead",
	);

	const targetStartTimeTicks =
		element && placementMode === "clip-start" ? element.startTime : currentTime;

	const attribution =
		element?.type === "audio" && element.sourceType === "library"
			? element.attribution
			: undefined;

	const sectionKeySuffix = element?.id ?? "system";

	return (
		<div className="flex h-full min-h-0 flex-col">
			{attribution && (
				<Section sectionKey={`openverse-attribution:${sectionKeySuffix}`} showTopBorder={false}>
					<SectionHeader>
						<SectionTitle>Openverse Credit</SectionTitle>
					</SectionHeader>
					<SectionContent className="space-y-2 pt-2 text-xs">
						<div className="rounded-md border border-border/70 bg-muted/20 p-2.5 space-y-1.5">
							<p className="font-medium text-foreground">
								{attribution.title || element?.name}
							</p>
							<p className="text-[11px] text-muted-foreground">
								{attribution.attributionText ||
									`By ${attribution.creator || "Openverse creator"} (${(attribution.license || "CC").toUpperCase()})`}
							</p>
							<div className="flex items-center gap-2 pt-0.5">
								{attribution.attributionText && (
									<button
										type="button"
										onClick={() => {
											void navigator.clipboard.writeText(
												attribution.attributionText!,
											);
											toast.success("Copied attribution credit");
										}}
										className="inline-flex items-center gap-1 rounded bg-background px-2 py-0.5 text-[11px] border hover:bg-muted cursor-pointer"
									>
										<Copy className="size-3" />
										Copy credit
									</button>
								)}
								{attribution.foreignLandingUrl && (
									<a
										href={attribution.foreignLandingUrl}
										target="_blank"
										rel="noreferrer"
										className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
									>
										Source
										<ExternalLink className="size-3" />
									</a>
								)}
							</div>
						</div>
					</SectionContent>
				</Section>
			)}

			<Section
				sectionKey={`sound-effects-browser:${sectionKeySuffix}`}
				showTopBorder={Boolean(attribution)}
				className="flex min-h-0 flex-1 flex-col"
			>
				<SectionHeader>
					<SectionTitle>Sound Effects</SectionTitle>
				</SectionHeader>
				<SectionContent className="flex min-h-0 flex-1 flex-col gap-2 pt-2 overflow-hidden">
					{element && (
						<div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/20 px-2 py-1 text-[11px]">
							<span className="text-muted-foreground">Insert at:</span>
							<div className="flex items-center gap-1">
								<button
									type="button"
									onClick={() => setPlacementMode("playhead")}
									className={cn(
										"rounded px-2 py-0.5 font-medium cursor-pointer",
										placementMode === "playhead"
											? "bg-primary text-black"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									Playhead
								</button>
								<button
									type="button"
									onClick={() => setPlacementMode("clip-start")}
									className={cn(
										"rounded px-2 py-0.5 font-medium cursor-pointer",
										placementMode === "clip-start"
											? "bg-primary text-black"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									Clip Start
								</button>
							</div>
						</div>
					)}

					<div className="min-h-0 flex-1 overflow-hidden">
						<SoundEffectsBrowser
							targetStartTimeTicks={targetStartTimeTicks}
							compact
						/>
					</div>
				</SectionContent>
			</Section>
		</div>
	);
}
