/**
 * Gemini Developer API client, model constants, limits, and protocol helpers
 * for the backend Gemini routes (`/api/gemini/*`).
 */
import { GoogleGenAI } from "@google/genai";
import {
  createGoogleGenerativeAI,
  type GoogleGenerativeAIProvider,
} from "@ai-sdk/google";
import type { LanguageModel } from "ai";

export const GEMINI_MODELS = [
  {
    id: "gemini-4-neon",
    label: "Gemini 4 Neon",
    description: "Fast multimodal reasoning, balanced for video & chat",
  },
  {
    id: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    description: "High-intelligence model with deep multimodal reasoning",
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    description: "Lightweight, ultra-fast model for quick responses",
  },
] as const;

export type GeminiModelId = (typeof GEMINI_MODELS)[number]["id"];
export const DEFAULT_GEMINI_MODEL: GeminiModelId = "gemini-4-neon";
export const GEMINI_MODEL: GeminiModelId = DEFAULT_GEMINI_MODEL;
export const GEMINI_MODEL_LABEL = "Gemini 4 Neon";

export const GEMINI_THINKING_LEVELS = ["low", "medium", "high"] as const;
export type GeminiThinkingLevel = (typeof GEMINI_THINKING_LEVELS)[number];

export const GEMINI_MAX_FILE_BYTES = 2_000_000_000;
export const GEMINI_REQUEST_TIMEOUT_MS = 15 * 60 * 1000;
export const GEMINI_MAX_ATTACHMENTS = 10;
export const GEMINI_MAX_PROMPT_CHARS = 100_000;

export const GEMINI_IMAGE_EDIT_MODEL = "gemini-nano-banana-2.1";
export const GEMINI_IMAGE_EDIT_MODEL_LABEL = "Nano Banana 2.1";

export const GEMINI_VIDEO_EDIT_MODEL = "gemini-omni-1.2-flash";
export const GEMINI_VIDEO_EDIT_FALLBACK_MODEL = "gemini-omni-1.1-flash";
export const GEMINI_VIDEO_EDIT_MODEL_LABEL = "Omni Flash 1.2";
export const GEMINI_VIDEO_EDIT_MAX_SECONDS = 15;

export const GEMINI_FILE_NAME_PATTERN =
  /^(?:files\/[a-z0-9-]{1,40}|bavk-files\/(?:video|audio|image)\/[A-Za-z0-9._-]{1,120})$/;

export const GEMINI_EDIT_ELEMENT_TYPES = [
  "video",
  "image",
  "text",
  "sticker",
  "graphic",
] as const;

const GEMINI_UPLOAD_MIME_TYPES = new Set<string>([
  "video/mp4",
  "video/mpeg",
  "video/mov",
  "video/avi",
  "video/x-flv",
  "video/mpg",
  "video/webm",
  "video/wmv",
  "video/3gpp",
  "audio/wav",
  "audio/mp3",
  "audio/aiff",
  "audio/aac",
  "audio/ogg",
  "audio/flac",
  "audio/mpeg",
  "audio/m4a",
  "audio/l16",
  "audio/opus",
  "audio/alaw",
  "audio/mulaw",
  "audio/webm",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
  "image/heif",
]);

export function isGeminiUploadMimeType(mimeType: string): boolean {
  return GEMINI_UPLOAD_MIME_TYPES.has(mimeType);
}

export interface GeminiFileInfo {
  name: string;
  uri: string;
  mimeType: string;
  state: string;
  expirationTime?: string;
  error?: string;
}

export interface GeminiChatAttachment {
  name: string;
  agentic?: boolean;
}

export interface GeminiUsage {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  toolUseTokens: number;
}

export type GeminiStreamEvent =
  | { type: "interaction"; id: string }
  | { type: "thought"; text: string }
  | { type: "text"; text: string }
  | { type: "processing" }
  | {
      type: "progress";
      toolName?: string;
      step: string;
      detail?: string;
      current?: number;
      total?: number;
    }
  | { type: "tool_result"; toolName: string; result: Record<string, unknown> }
  | { type: "done"; status: string; usage?: GeminiUsage }
  | { type: "error"; message: string };

export type GeminiEditArea =
  | { kind: "point"; x: number; y: number }
  | { kind: "box"; x: number; y: number; width: number; height: number }
  | { kind: "whole" };

export type GeminiEditAction = "generate" | "properties" | "none";

export interface GeminiPropertyChange {
  key: string;
  value: number | string | boolean;
}

export interface GeminiEditPlan {
  action: GeminiEditAction;
  target: string;
  summary: string;
  editPrompt?: string;
  changes?: GeminiPropertyChange[];
}

export type GeminiEditEvent =
  | {
      type: "status";
      stage: "planning" | "generating" | "finishing";
      model?: string;
    }
  | ({ type: "plan" } & GeminiEditPlan)
  | { type: "image"; mimeType: string; data: string }
  | { type: "video"; mimeType: string; fileName?: string; data?: string }
  | { type: "error"; message: string }
  | { type: "done" };

let cachedApiKey: string | null = null;
let client: GoogleGenAI | undefined;
let googleProvider: GoogleGenerativeAIProvider | undefined;

/** Returns the server-only Gemini / Google Cloud API key, or null when unconfigured. */
export function getGeminiApiKey(): string | null {
  return (
    process.env.GOOGLE_CLOUD_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    null
  );
}

export function hasGeminiCredentials(): boolean {
  return Boolean(getGeminiApiKey());
}

function ensureClientCache(apiKey: string) {
  if (cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    client = undefined;
    googleProvider = undefined;
  }
}

export function getGoogleProvider(): GoogleGenerativeAIProvider {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      "Missing API key. Set GOOGLE_CLOUD_API_KEY or GEMINI_API_KEY in bavk/.env."
    );
  }
  ensureClientCache(apiKey);
  googleProvider ??= createGoogleGenerativeAI({ apiKey });
  return googleProvider;
}

export function getLanguageModel(modelId: string): LanguageModel {
  const google = getGoogleProvider();
  return google(modelId);
}

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  ensureClientCache(apiKey);
  client ??= new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { "x-goog-api-client": "vertex-agent-studio-getcode/1" },
    },
  });
  return client;
}

export function getGeminiBaseUrl(): string {
  return (
    process.env.GOOGLE_GEMINI_BASE_URL ||
    "https://generativelanguage.googleapis.com"
  ).replace(/\/+$/, "");
}

const NO_STORE = { "Cache-Control": "no-store" };

export function jsonResponse({
  body,
  status = 200,
}: {
  body: unknown;
  status?: number;
}): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function jsonError({
  status,
  message,
}: {
  status: number;
  message: string;
}): Response {
  return jsonResponse({ body: { error: message }, status });
}

export function missingKeyResponse(): Response {
  return jsonError({
    status: 503,
    message:
      "Missing API key. Set GOOGLE_CLOUD_API_KEY or GEMINI_API_KEY in bavk/.env.",
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readGoogleErrorMessage({ text }: { text: unknown }): string | null {
  if (typeof text !== "string" || !/^\s*[[{]/.test(text)) return null;

  try {
    const parsed: unknown = JSON.parse(text);
    for (const entry of Array.isArray(parsed) ? parsed : [parsed]) {
      if (
        isRecord(entry) &&
        isRecord(entry.error) &&
        typeof entry.error.message === "string"
      ) {
        return entry.error.message;
      }
    }
  } catch {
    // Not JSON after all.
  }

  return null;
}

export function describeGeminiError({
  error,
  fallback,
}: {
  error: unknown;
  fallback: string;
}): { status: number; message: string } {
  let status = 502;
  if (isRecord(error)) {
    const rawStatus = error.statusCode ?? error.status;
    if (typeof rawStatus === "number" && rawStatus >= 400 && rawStatus < 600) {
      status = rawStatus;
    }
  }

  const rawMessage =
    error instanceof Error && error.message ? error.message : fallback;

  const responseBody = isRecord(error)
    ? (error.responseBody ?? error.body)
    : undefined;

  const responseMessage =
    responseBody !== undefined
      ? readGoogleErrorMessage({ text: responseBody })
      : null;

  const message =
    responseMessage ||
    readGoogleErrorMessage({ text: rawMessage }) ||
    rawMessage;

  return { status, message: String(message).slice(0, 600) };
}
