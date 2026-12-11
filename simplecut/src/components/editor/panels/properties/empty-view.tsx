"use client";

import { AudioLines, Settings2 } from "lucide-react";
import { Button } from "@/components/editor-ui/button";
import { Section, SectionContent, SectionHeader, SectionTitle } from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { frameRateToFloat } from "@/fps/utils";

export function EmptyView({
	onOpenSoundEffects,
}: {
	onOpenSoundEffects?: () => void;
}) {
	const activeProject = useEditor((e) => e.project.getActiveOrNull());
	const canvas = activeProject?.settings.canvasSize;
	const fps = activeProject?.settings.fps
		? Math.round(frameRateToFloat(activeProject.settings.fps) * 100) / 100
		: 30;

	return (
		<div className="flex h-full min-h-0 flex-col overflow-y-auto">
			<Section sectionKey="system-properties:overview" showTopBorder={false}>
				<SectionHeader>
					<SectionTitle>System Properties</SectionTitle>
				</SectionHeader>
				<SectionContent className="space-y-3 pt-2 text-xs">
					<div className="rounded-md border border-border/70 bg-muted/20 p-2.5 space-y-1.5">
						<div className="flex items-center justify-between gap-2">
							<span className="text-muted-foreground">Project</span>
							<span className="truncate font-medium text-foreground">
								{activeProject?.metadata.name || "Untitled"}
							</span>
						</div>
						<div className="flex items-center justify-between gap-2">
							<span className="text-muted-foreground">Canvas</span>
							<span className="font-mono text-foreground">
								{canvas ? `${canvas.width}×${canvas.height}` : "1920×1080"}
							</span>
						</div>
						<div className="flex items-center justify-between gap-2">
							<span className="text-muted-foreground">Frame Rate</span>
							<span className="font-mono text-foreground">{fps} fps</span>
						</div>
						<div className="flex items-center justify-between gap-2">
							<span className="text-muted-foreground">Audio Limiter</span>
							<span className="font-mono text-foreground">-1 dBFS</span>
						</div>
					</div>

					<div className="rounded-md border border-border/70 bg-muted/15 p-2.5 space-y-2">
						<div className="flex items-center gap-2 font-medium text-foreground">
							<AudioLines className="size-3.5 text-primary" />
							<span>Openverse Sound Effects</span>
						</div>
						<p className="text-[11px] text-muted-foreground leading-relaxed">
							Search openly licensed sound effects via the Openverse Audio API and drop them directly onto your video timeline.
						</p>
						{onOpenSoundEffects && (
							<Button
								type="button"
								size="sm"
								variant="secondary"
								onClick={onOpenSoundEffects}
								className="h-7 w-full text-xs cursor-pointer"
							>
								Search Sound Effects
							</Button>
						)}
					</div>

					<div className="flex items-start gap-2 rounded-md border border-dashed border-border/70 p-2.5 text-[11px] text-muted-foreground">
						<Settings2 className="mt-0.5 size-3.5 shrink-0 opacity-75" />
						<span>
							Click any clip on the timeline to edit its Transform, Audio, Speed, Masks, or Visual Effects properties.
						</span>
					</div>
				</SectionContent>
			</Section>
		</div>
	);
}
