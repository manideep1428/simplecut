import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { BUNDLED_PLUGIN_SKILLS } from "../../bundled-assets";
import { definePlugin } from "../../agent-plugins";
import { soundEffectsTool, type AgentTool } from "../../gemini-agent-workflow";
import { htmlMotionRecipe, listHtmlMotionTemplates } from "./renderer";

const layerTiming = {
  name: z.string().trim().min(1).max(100).optional(),
  startSeconds: z.number().min(0).max(86400).optional(),
};
const layerPosition = {
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
  scale: z.number().min(0.05).max(3).optional(),
};
const studioRecipeSchema = z.object({
  options: z.array(z.object({
    key: z.string(),
    text: z.string().optional(),
    number: z.number().optional(),
  }).refine((option) => (option.text !== undefined) !== (option.number !== undefined))).max(12).optional(),
}).passthrough().transform(({ options, ...recipe }) => ({
  ...recipe,
  ...(options ? { parameters: Object.fromEntries(options.map((option) => [option.key, option.text ?? option.number])) } : {}),
})).pipe(htmlMotionRecipe);

const layerPlanSchema = z.object({
  layers: z.array(z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("text"),
      ...layerTiming,
      ...layerPosition,
      text: z.string().trim().min(1).max(240),
      duration: z.number().min(0.25).max(600).default(3),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      fontFamily: z.string().trim().min(1).max(80).optional(),
      fontSize: z.number().min(8).max(240).optional(),
    }),
    z.object({
      kind: z.literal("graphic"),
      ...layerTiming,
      ...layerPosition,
      shape: z.enum(["rectangle", "ellipse", "polygon", "star"]),
      duration: z.number().min(0.25).max(600).default(3),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    }),
    z.object({
      kind: z.literal("sound"),
      ...layerTiming,
      query: z.string().trim().min(1).max(100),
      gainDb: z.number().min(-60).max(20).optional(),
    }),
    z.object({
      kind: z.literal("html"),
      ...layerTiming,
      ...layerPosition,
      recipe: studioRecipeSchema,
    }),
  ])).min(1).max(12),
});

export const studioLayersTool: AgentTool = {
  name: "compose_studio_layers",
  get description() {
    return "Adds a composition as editable Studio layers. Available HTML animations: " +
      listHtmlMotionTemplates().map((item) =>
        item.id + " (" + item.parts.join(", ") + ")" +
        (item.controls?.length ? " with controls " + item.controls.map((control) => control.key).join(", ") : ""),
      ).join("; ") +
      ". Use native text for labels, graphic for Studio shapes, HTML for transparent animations, and sound for Openverse cues.";
  },
  parameters: {
    type: "OBJECT",
    properties: {
      layers: {
        type: "ARRAY",
        description: "List visual layers from back to front so the final visual layer sits on top.",
        items: {
          type: "OBJECT",
          required: ["kind"],
          properties: {
            kind: { type: "STRING", enum: ["text", "graphic", "sound", "html"] },
            name: { type: "STRING" },
            startSeconds: { type: "NUMBER", description: "Absolute timeline seconds. Omit for the playhead." },
            x: { type: "NUMBER", description: "Horizontal center from 0 (left) to 1 (right)." },
            y: { type: "NUMBER", description: "Vertical center from 0 (top) to 1 (bottom)." },
            scale: { type: "NUMBER", description: "Optional visual scale from 0.05 to 3." },
            text: { type: "STRING", description: "Required for a native text layer." },
            fontFamily: { type: "STRING", description: "A native Studio font for a text layer." },
            fontSize: { type: "NUMBER", description: "Native text size in pixels." },
            shape: { type: "STRING", enum: ["rectangle", "ellipse", "polygon", "star"], description: "Required for a native graphic layer." },
            color: { type: "STRING", description: "Text or shape color as a six-digit hex value." },
            duration: { type: "NUMBER", description: "Native text or shape duration in seconds." },
            query: { type: "STRING", description: "Required for sound. Concise Openverse query." },
            gainDb: { type: "NUMBER", description: "Sound gain in dB. Default -18." },
            recipe: {
              type: "OBJECT",
              description: "Required for an HTML animation layer.",
              required: ["template", "duration"],
              properties: {
                template: { type: "STRING", description: "Installed animation template ID." },
                part: { type: "STRING", description: "Named group in that template. Default scene." },
                duration: { type: "NUMBER", description: "Animation duration from 0.5 to 8 seconds." },
                color: { type: "STRING", description: "Six-digit hex stroke color." },
                speed: { type: "NUMBER", description: "Draw-on speed, from 0.25 to 4." },
                options: {
                  type: "ARRAY",
                  description: "Optional template controls. Supply one text or number value per key.",
                  items: {
                    type: "OBJECT",
                    required: ["key"],
                    properties: { key: { type: "STRING" }, text: { type: "STRING" }, number: { type: "NUMBER" } },
                  },
                },
              },
            },
          },
        },
      },
    },
    required: ["layers"],
  },
  execute: async (args, context) => {
    const parsed = layerPlanSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message || "Invalid Studio layer plan." };
    }
    const layers = await Promise.all(parsed.data.layers.map(async (layer) => {
      if (layer.kind === "html") {
        const template = listHtmlMotionTemplates().find((item) => item.id === layer.recipe.template);
        return { ...layer, recipe: { ...layer.recipe, controls: template?.controls } };
      }
      if (layer.kind !== "sound") return layer;
      const sound = await soundEffectsTool.execute({
        query: layer.query,
        action: "insert",
        startSeconds: layer.startSeconds,
        gainDb: layer.gainDb,
        limit: 1,
      }, context);
      return {
        ...layer,
        effect: sound.selectedEffect,
        gainDb: sound.gainDb,
        ...(sound.success ? {} : { error: sound.error }),
      };
    }));
    return { success: true, version: 1, layers, message: "Prepared the layers for the Studio timeline." };
  },
};

const localSkillsDir = typeof import.meta.dir === "string" ? join(import.meta.dir, "skills") : "";

export default definePlugin({
  name: "html-motion",
  version: "1.0.0",
  description: "Creates timed Studio compositions from native elements and transparent HTML animation layers.",
  tools: [studioLayersTool],
  ...(localSkillsDir && existsSync(localSkillsDir) ? { skillsDir: localSkillsDir } : {}),
  bundledSkills: BUNDLED_PLUGIN_SKILLS["html-motion"],
});
