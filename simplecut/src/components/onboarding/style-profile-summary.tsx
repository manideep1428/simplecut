"use client";

import type { ComponentType } from "react";
import {
	AudioLines,
	Film,
	Layers,
	Palette,
	Subtitles,
	Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { StyleProfile } from "@/lib/style-onboarding";

function StyleAxisCard({
	icon: Icon,
	title,
	value,
}: {
	icon: ComponentType<{ className?: string }>;
	title: string;
	value: string;
}) {
	return (
		<div className="border-border/70 bg-background/60 rounded-xl border p-3.5">
			<div className="mb-1.5 flex items-center gap-2">
				<Icon className="text-primary size-4 shrink-0" />
				<span className="text-xs font-semibold tracking-tight">{title}</span>
			</div>
			<p className="text-muted-foreground text-xs leading-relaxed">{value}</p>
		</div>
	);
}

export function StyleProfileSummary({
	styleProfile,
}: {
	styleProfile: StyleProfile;
}) {
	return (
		<div className="space-y-4">
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
				<StyleAxisCard
					icon={Zap}
					title="Pacing & Cuts"
					value={styleProfile.pacing}
				/>
				<StyleAxisCard
					icon={Palette}
					title="Color & Visual Look"
					value={styleProfile.colorAndLook}
				/>
				<StyleAxisCard
					icon={Subtitles}
					title="Caption Style"
					value={styleProfile.captionStyle}
				/>
				<StyleAxisCard
					icon={AudioLines}
					title="Audio, Music & SFX"
					value={styleProfile.audioAndSfx}
				/>
				<StyleAxisCard
					icon={Layers}
					title="Motion & Transitions"
					value={styleProfile.motionAndTransitions}
				/>
				<StyleAxisCard
					icon={Film}
					title="Story & Hook Arc"
					value={styleProfile.storyStructure}
				/>
			</div>

			{styleProfile.recommendedBuiltInSkills.length > 0 && (
				<div className="border-border/60 border-t pt-3.5">
					<p className="mb-2 text-xs font-semibold">
						Paired SimpleCut Built-In Skills
					</p>
					<div className="flex flex-wrap gap-1.5">
						{styleProfile.recommendedBuiltInSkills.map((skillName) => (
							<Badge key={skillName} variant="secondary">
								{skillName}
							</Badge>
						))}
					</div>
				</div>
			)}

			<div className="border-border/60 grid grid-cols-1 gap-4 border-t pt-3.5 sm:grid-cols-2">
				<div>
					<p className="mb-1.5 text-xs font-semibold text-emerald-500">
						Signature DO Rules
					</p>
					<ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs">
						{styleProfile.signatureRules.map((rule, idx) => (
							<li key={idx}>{rule}</li>
						))}
					</ul>
				</div>
				<div>
					<p className="mb-1.5 text-xs font-semibold text-amber-500">
						Avoid (Style Breakers)
					</p>
					<ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs">
						{styleProfile.avoidRules.map((rule, idx) => (
							<li key={idx}>{rule}</li>
						))}
					</ul>
				</div>
			</div>
		</div>
	);
}
