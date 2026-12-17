import { z } from "zod";
import type { Decide } from "../../gemini-decision";

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const shortVisual = z.object({
  setting: z.enum(["room", "city", "hills", "sky", "paper"]),
  sky: z.enum(["day", "night", "sunset", "storm", "space", "mint"]),
  pose: z.enum(["none", "idle", "think", "celebrate", "hold", "point", "wave", "shrug", "stressed", "present", "push"]),
  emotion: z.enum(["happy", "shocked", "worried", "sad", "confident", "determined", "neutral", "excited", "thinking", "angry"]),
  outfitColor: color,
  prop: z.enum(["none", "bulb", "brain", "clock", "moneybag", "coins", "house", "trophy", "heart", "lock",
    "hourglass", "warning", "laptop", "book", "phone", "calendar", "target", "money", "door"]),
  cue: z.string().trim().max(80),
  shapes: z.array(z.object({
    kind: z.enum(["box", "oval", "triangle"]), color,
    x: z.number().min(120).max(960), y: z.number().min(380).max(1190),
    width: z.number().min(8).max(300), height: z.number().min(8).max(300),
  }).strict()).max(6),
}).strict();

export function hasSubject(scene: z.infer<typeof shortVisual>) {
  return scene.pose !== "none" || scene.prop !== "none" || scene.shapes.length > 0;
}

export async function shortTranscript(decide: Decide, windows: { start: number; end: number }[]) {
  const duration = windows.at(-1)!.end;
  const { captions } = await decide({
    stage: "transcript",
    task: "Listen to the recording (" + duration + " seconds). Return captions covering all spoken words, " +
      "in the original language. Each text contains 1 to 3 words. Give start as the actual onset in decimal " +
      "seconds from zero, strictly increasing and less than the recording duration. Skip silence.",
    schema: z.object({
      captions: z.array(z.object({
        start: z.number().nonnegative().lt(duration),
        text: z.string().trim().min(1).max(90).refine(value => value.split(/\s+/).length <= 3),
      }).strict()).min(1).max(900).refine(items => items.every((c, i) => !i || c.start > items[i - 1]!.start)),
    }).strict(),
  });
  return windows.map(window => {
    const cues = captions.filter(c => c.start >= window.start && c.start < window.end);
    return { ...window, text: cues.map(c => c.text).join(" "), cues };
  });
}
