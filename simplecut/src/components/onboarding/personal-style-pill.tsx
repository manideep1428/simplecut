"use client";

import Link from "next/link";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { Check, Loader2, Lock, Sparkles, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { api } from "@convex/_generated/api";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/editor-ui/popover";
import { Switch } from "@/components/editor-ui/switch";
import { Button } from "@/components/editor-ui/button";
import { Badge } from "@/components/ui/badge";
import { InputGroupButton } from "@/components/ui/input-group";
import type { UserStyleSkillRecord } from "@/lib/style-onboarding";
import { cn } from "@/utils/ui";

export function PersonalStylePill() {
	const { isAuthenticated } = useConvexAuth();
	const onboardingState = useQuery(
		api.userSkills.getOnboardingState,
		isAuthenticated ? {} : "skip",
	);
	const latestJob = useQuery(
		api.userSkills.getLatestStyleJob,
		isAuthenticated ? {} : "skip",
	);
	const setActiveSkill = useMutation(api.userSkills.setActiveSkill);

	if (!isAuthenticated || onboardingState === undefined) {
		return null;
	}

	const isLearning =
		latestJob?.status === "queued" || latestJob?.status === "running";
	const skills = (onboardingState.skills ?? []) as UserStyleSkillRecord[];
	const activeSkill = onboardingState.activeSkill as UserStyleSkillRecord | null;
	const latestSkill = activeSkill ?? skills[0] ?? null;

	if (!latestSkill) {
		if (isLearning && latestJob) {
			return (
				<Link href="/settings?tab=personality">
					<InputGroupButton
						type="button"
						variant="outline"
						size="sm"
						aria-label={`Learning style (${latestJob.progress}%)`}
						title={latestJob.message}
						className="border-primary/40 bg-primary/10 text-primary h-8 shrink-0 gap-1.5 rounded-lg px-2 text-xs"
					>
						<Loader2 className="size-3.5 animate-spin" />
						<span>Learning {latestJob.progress}%</span>
					</InputGroupButton>
				</Link>
			);
		}
		return (
			<Link href="/onboarding">
				<InputGroupButton
					type="button"
					variant="outline"
					size="sm"
					aria-label="Bring your editing style"
					title="Upload 3–10 videos to teach Gemini AI your personal editing style"
					className="h-8 shrink-0 gap-1.5 rounded-lg border-dashed px-2 text-xs text-muted-foreground hover:text-foreground"
				>
					<Sparkles className="size-3.5 text-primary" />
					<span className="hidden sm:inline">Bring Style</span>
				</InputGroupButton>
			</Link>
		);
	}

	const isEnabled = Boolean(activeSkill);

	return (
		<Popover>
			<PopoverTrigger asChild>
				<InputGroupButton
					type="button"
					variant="outline"
					size="sm"
					aria-label={`Personal editing style: ${isEnabled ? latestSkill.name : "paused"}`}
					title={
						isEnabled
							? `Private AI style active: ${latestSkill.name}`
							: `Personal AI style paused (${latestSkill.name})`
					}
					className={cn(
						"h-8 shrink-0 gap-1.5 rounded-lg px-2 text-xs transition-colors",
						isEnabled &&
							"border-primary/50 bg-primary/10 text-primary hover:bg-primary/15",
					)}
				>
					<Sparkles className="size-3.5" />
					<span className="max-w-28 truncate font-medium">
						{isEnabled ? latestSkill.name : "Style Off"}
					</span>
				</InputGroupButton>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-80 p-3.5">
				<div className="space-y-3">
					<div className="flex items-start justify-between gap-2">
						<div className="space-y-0.5">
							<div className="flex items-center gap-1.5">
								<span className="text-xs font-semibold">
									Personal Style Skill
								</span>
								<Badge variant="outline" className="h-4 gap-1 px-1.5 text-[10px]">
									<Lock className="size-2.5" />
									Only Your Chats
								</Badge>
							</div>
							<p className="text-muted-foreground text-[11px]">
								Injected privately into your SimpleCut AI sessions.
							</p>
						</div>
						<Switch
							checked={isEnabled}
							aria-label="Toggle personal editing style in chat"
							onCheckedChange={async (checked) => {
								await setActiveSkill({
									skillId: checked ? latestSkill.skillId : null,
								});
								toast.success(
									checked
										? `"${latestSkill.name}" enabled for your AI chats.`
										: "Personal editing style paused for this chat.",
								);
							}}
						/>
					</div>

					<div className="space-y-1.5">
						{skills.map((skill) => (
							<button
								key={skill.skillId}
								type="button"
								onClick={async () => {
									await setActiveSkill({ skillId: skill.skillId });
									toast.success(`Switched active style to "${skill.name}".`);
								}}
								className={cn(
									"border-border/70 bg-background/60 hover:bg-accent/50 flex w-full items-start justify-between gap-2 rounded-lg border p-2 text-left transition-colors",
									skill.isActive && "border-primary/50 bg-primary/10",
								)}
							>
								<div className="min-w-0">
									<p className="truncate text-xs font-medium">{skill.name}</p>
									<p className="text-muted-foreground line-clamp-2 text-[11px]">
										{skill.description}
									</p>
								</div>
								{skill.isActive && (
									<Check className="text-primary mt-0.5 size-3.5 shrink-0" />
								)}
							</button>
						))}
					</div>

					{latestSkill.styleProfile.recommendedBuiltInSkills.length > 0 && (
						<div className="border-border/60 border-t pt-2.5">
							<p className="text-muted-foreground mb-1 text-[10px] font-medium uppercase">
								Paired Built-In Skills
							</p>
							<div className="flex flex-wrap gap-1">
								{latestSkill.styleProfile.recommendedBuiltInSkills.map(
									(name) => (
										<Badge
											key={name}
											variant="secondary"
											className="text-[10px]"
										>
											{name}
										</Badge>
									),
								)}
							</div>
						</div>
					)}

					<div className="border-border/60 flex items-center justify-between gap-2 border-t pt-2.5">
						<Button variant="ghost" size="sm" asChild className="h-7 px-2 text-xs">
							<Link href="/onboarding">
								New Clips (3–10)
							</Link>
						</Button>
						<Button variant="outline" size="sm" asChild className="h-7 gap-1.5 text-xs">
							<Link href="/settings?tab=personality">
								<SlidersHorizontal className="size-3" />
								Personality Settings
							</Link>
						</Button>
					</div>
				</div>
			</PopoverContent>
		</Popover>
	);
}
