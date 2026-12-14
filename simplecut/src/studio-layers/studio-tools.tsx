"use client";

import { bavkFetch } from "@/lib/bavk-client";
import { useEffect, useState } from "react";
import { Layers3 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/editor-ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { InputGroupButton } from "@/components/ui/input-group";
import { useEditor } from "@/editor/use-editor";
import { generateUUID } from "@/utils/id";
import { insertStudioLayers } from "./timeline";
import { getActiveStudioSkill, type TemplateControl } from "./types";

interface TemplateOption {
	id: string;
	name: string;
	parts: string[];
	controls?: TemplateControl[];
}

const fieldClass = "w-full rounded-md border border-border bg-background p-2 text-foreground";

export function StudioTools() {
	const editor = useEditor();
	const settings = useEditor((current) => current.project.getActiveOrNull()?.settings);
	const activeSkill = getActiveStudioSkill(settings);
	const skills = settings?.studioSkills ?? [];
	const [open, setOpen] = useState(false);
	const [view, setView] = useState<"animation" | "skills">("animation");
	const [templates, setTemplates] = useState<TemplateOption[]>([]);
	const [templateId, setTemplateId] = useState("");
	const [part, setPart] = useState("scene");
	const [duration, setDuration] = useState(3);
	const [templateError, setTemplateError] = useState("");
	const [editingId, setEditingId] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [instructions, setInstructions] = useState("");

	useEffect(() => {
		if (!open) return;
		const abort = new AbortController();
		void (async () => {
			try {
				setTemplateError("");
				const response = await bavkFetch("/api/studio/layers/templates", { signal: abort.signal });
				if (!response.ok) throw new Error("Could not load animation templates.");
				const data = await response.json() as { templates: TemplateOption[] };
				if (!abort.signal.aborted) {
					setTemplates(data.templates);
					setTemplateId((current) => data.templates.some((template) => template.id === current)
						? current : data.templates[0]?.id ?? "");
				}
			} catch {
				if (!abort.signal.aborted) setTemplateError("Could not load animation templates.");
			}
		})();
		return () => abort.abort();
	}, [open]);

	const template = templates.find((item) => item.id === templateId);
	const insert = () => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		if (!template || !projectId || !sceneId || !Number.isFinite(duration) || duration < 0.5 || duration > 8) return;
		const outcome = insertStudioLayers({
			editor,
			projectId,
			sceneId,
			playhead: editor.playback.getCurrentTime(),
			layers: [{
				kind: "html",
				name: template.name,
				recipe: {
					template: template.id,
					part: template.parts.includes(part) ? part : template.parts[0],
					duration,
					color: "#ffe4a3",
					speed: 1,
					controls: template.controls,
				},
			}],
		});
		if (outcome.count) {
			toast.success("Animation queued at the playhead.");
			setOpen(false);
		}
	};

	const startSkill = (id?: string) => {
		const skill = skills.find((item) => item.id === id);
		setEditingId(skill?.id ?? "");
		setName(skill?.name ?? "");
		setInstructions(skill?.instructions ?? "");
	};

	const saveSkill = () => {
		const draft = { id: editingId || generateUUID(), name: name.trim(), instructions: instructions.trim() };
		if (!draft.name || !draft.instructions) return;
		const next = editingId ? skills.map((skill) => skill.id === draft.id ? draft : skill) : [...skills, draft];
		void editor.project.updateSettings({
			settings: { studioSkills: next, activeStudioSkillId: draft.id },
		});
		setEditingId(null);
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger render={
				<InputGroupButton type="button" variant="outline" size="sm" aria-label="Studio tools"
					title={activeSkill ? "Studio skill: " + activeSkill.name : "Studio tools"}
					className="h-8 shrink-0 gap-1.5 rounded-lg px-2 text-xs" />
			}>
				<Layers3 className="size-3.5" />
				<span className="max-w-24 truncate">{activeSkill?.name ?? "Layers"}</span>
			</DialogTrigger>
			<DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
				<DialogHeader><DialogTitle>Studio tools</DialogTitle></DialogHeader>
				<div className="flex gap-2">
					<Button type="button" size="sm" variant={view === "animation" ? "secondary" : "ghost"} onClick={() => setView("animation")}>
						Animation
					</Button>
					<Button type="button" size="sm" variant={view === "skills" ? "secondary" : "ghost"} onClick={() => setView("skills")}>
						Project skills
					</Button>
				</div>
				{view === "animation" ? (
					<div className="grid gap-3">
						{templateError && <p role="alert" className="text-destructive">{templateError}</p>}
						<label className="grid gap-1">Template
							<select className={fieldClass} value={templateId} onChange={(event) => {
								setTemplateId(event.target.value);
								setPart("scene");
							}}>
								{!templates.length && <option value="">{templateError ? "Templates unavailable" : "Loading templates"}</option>}
								{templates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
							</select>
						</label>
						{template && template.parts.length > 1 && (
							<label className="grid gap-1">Layer
								<select className={fieldClass} value={part} onChange={(event) => setPart(event.target.value)}>
									{template.parts.map((item) => <option key={item} value={item}>{item}</option>)}
								</select>
							</label>
						)}
						<label className="grid gap-1">Duration in seconds
							<input className={fieldClass} type="number" min={0.5} max={8} step={0.5} value={Number.isFinite(duration) ? duration : ""}
								onChange={(event) => setDuration(event.target.valueAsNumber)} />
						</label>
						<Button type="button" disabled={!template || !Number.isFinite(duration) || duration < 0.5 || duration > 8} onClick={insert}>
							Add at playhead
						</Button>
					</div>
				) : (
					<div className="grid gap-3">
						<label className="grid gap-1">Skill used in chat
							<select className={fieldClass} value={activeSkill?.id ?? ""} onChange={(event) => {
								void editor.project.updateSettings({ settings: { activeStudioSkillId: event.target.value || null } });
								setEditingId(null);
							}}>
								<option value="">None</option>
								{skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
							</select>
						</label>
						{editingId === null ? (
							<div className="flex flex-wrap gap-2">
								<Button type="button" size="sm" onClick={() => startSkill()}>Add skill</Button>
								{activeSkill && (
									<Button type="button" size="sm" variant="outline" onClick={() => startSkill(activeSkill.id)}>Edit skill</Button>
								)}
							</div>
						) : (
							<>
								<label className="grid gap-1">Name
									<input className={fieldClass} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
								</label>
								<label className="grid gap-1">Instructions
									<textarea className={fieldClass} rows={5} value={instructions} maxLength={4000}
										onChange={(event) => setInstructions(event.target.value)} />
								</label>
								<p className="text-muted-foreground">Attach a reference video in chat when you use the skill.</p>
								<div className="flex gap-2">
									<Button type="button" size="sm" disabled={!name.trim() || !instructions.trim()} onClick={saveSkill}>Save and use</Button>
									<Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(null)}>Cancel</Button>
									{editingId && <Button type="button" size="sm" variant="ghost" onClick={() => {
										void editor.project.updateSettings({ settings: {
											studioSkills: skills.filter((skill) => skill.id !== editingId),
											activeStudioSkillId: null,
										} });
										setEditingId(null);
									}}>Remove skill</Button>}
								</div>
							</>
						)}
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
}
