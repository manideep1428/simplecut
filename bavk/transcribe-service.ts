/**
 * Word-level transcription service powered by Google Cloud Vertex AI
 * `gemini-3.5-transcribe` (which natively handles noisy audio & speech isolation
 * without needing a separate voice-isolation API).
 *
 * Keeps a small `TranscriptionProvider` interface so providers remain swappable.
 */
import {
  AudioTranscriptionConfigMode,
  GoogleGenAI,
  type WordInfo,
} from "@google/genai";
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { getServiceAccountPath } from "./gemini-veo-client";
import { isWorkersRuntime, readFileBytes } from "./runtime-io";
import { buildVertexOAuthGenAiClientForWorkers } from "./vertex-workers-auth";

export interface TranscriptWord {
  id: string;
  text: string;
  start: number;
  end: number;
  speaker?: string;
}

export interface TranscriptionResult {
  success: boolean;
  provider: string;
  model: string;
  language: string;
  fullText: string;
  words: TranscriptWord[];
  durationSeconds?: number;
  notice?: string;
}

export interface TranscriptionRequest {
  /** Path to the compact 16 kHz mono audio file (never video). */
  audioFilePath: string;
  mimeType?: string;
  language?: string;
  customVocabulary?: string[];
  enableDiarization?: boolean;
}

export interface TranscriptionProvider {
  readonly id: string;
  transcribe(request: TranscriptionRequest): Promise<TranscriptionResult>;
}

export function createVertexGenAiClient(): {
  client: GoogleGenAI;
  mode: "vertexai" | "apikey";
  project?: string;
  location?: string;
} {
  const secretsPath = getServiceAccountPath();
  const envProject =
    process.env.GOOGLE_CLOUD_PROJECT || process.env.VERTEX_PROJECT_ID;
  const location =
    process.env.GOOGLE_CLOUD_LOCATION ||
    process.env.VERTEX_LOCATION ||
    "global";

  if (secretsPath) {
    try {
      const secrets = JSON.parse(readFileSync(secretsPath, "utf8")) as {
        project_id?: string;
        client_email?: string;
        private_key?: string;
      };
      const project = envProject || secrets.project_id;
      if (project) {
        if (isWorkersRuntime()) {
          if (typeof secrets.client_email === "string" && typeof secrets.private_key === "string") {
            return {
              mode: "vertexai",
              project,
              location,
              client: buildVertexOAuthGenAiClientForWorkers({
                secrets: secrets as { client_email: string; private_key: string; project_id?: string },
                projectId: project,
                location,
              }),
            };
          }
        } else {
          return {
            mode: "vertexai",
            project,
            location,
            client: new GoogleGenAI({
              vertexai: true,
              project,
              location,
              googleAuthOptions: { keyFilename: secretsPath },
            }),
          };
        }
      }
    } catch (err) {
      console.warn(
        "[TranscribeService] Failed to read Vertex service account JSON:",
        err
      );
    }
  }

  if (envProject && !isWorkersRuntime()) {
    return {
      mode: "vertexai",
      project: envProject,
      location,
      client: new GoogleGenAI({
        vertexai: true,
        project: envProject,
        location,
      }),
    };
  }

  const apiKey =
    process.env.GOOGLE_CLOUD_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    "";

  if (apiKey && envProject && isWorkersRuntime()) {
    return {
      mode: "vertexai",
      project: envProject,
      location,
      client: new GoogleGenAI({
        vertexai: true,
        apiKey,
      }),
    };
  }

  return {
    mode: "apikey",
    client: new GoogleGenAI({ apiKey: apiKey || "missing-key" }),
  };
}

/** Parses protobuf Duration strings like `"1.250s"` or `"12s"` into seconds. */
export function parseOffsetSeconds(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return 0;
  const cleaned = value.trim().replace(/s$/i, "");
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? Math.max(0, num) : 0;
}

function normalizeWords(rawWords: WordInfo[], offsetSeconds = 0): TranscriptWord[] {
  const result: TranscriptWord[] = [];
  for (let i = 0; i < rawWords.length; i++) {
    const entry = rawWords[i] as WordInfo & {
      start_offset?: string;
      end_offset?: string;
      speaker?: string;
      text?: string;
    };
    const text = (entry.word ?? entry.text ?? "").trim();
    if (!text) continue;
    const start =
      parseOffsetSeconds(entry.startOffset ?? entry.start_offset) +
      offsetSeconds;
    const rawEnd =
      parseOffsetSeconds(entry.endOffset ?? entry.end_offset) + offsetSeconds;
    const end = Math.max(start + 0.05, rawEnd);
    result.push({
      id: `w_${i}_${randomUUID().slice(0, 6)}`,
      text,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      ...(entry.speaker ? { speaker: entry.speaker } : {}),
    });
  }
  return result;
}

/** Synthesizes word timings evenly across a phrase when only text/segment bounds exist. */
function interpolateWordsFromText(
  text: string,
  startTime = 0,
  endTime?: number
): TranscriptWord[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const totalDur = Math.max(tokens.length * 0.35, (endTime ?? tokens.length * 0.4) - startTime);
  const step = totalDur / tokens.length;
  return tokens.map((token, idx) => ({
    id: `w_${idx}_${randomUUID().slice(0, 6)}`,
    text: token,
    start: Math.round((startTime + idx * step) * 1000) / 1000,
    end: Math.round((startTime + (idx + 1) * step) * 1000) / 1000,
  }));
}

export class Gemini35VertexTranscriptionProvider implements TranscriptionProvider {
  readonly id = "gemini-3.5-transcribe";

  async transcribe(
    request: TranscriptionRequest
  ): Promise<TranscriptionResult> {
    const {
      audioFilePath,
      mimeType = "audio/mpeg",
      language = "auto",
      customVocabulary,
      enableDiarization = true,
    } = request;

    if (!existsSync(audioFilePath)) {
      throw new Error(`Audio file does not exist: ${audioFilePath}`);
    }

    const audioBytes = Buffer.from(await readFileBytes(audioFilePath));
    if (audioBytes.byteLength < 64) {
      throw new Error("Audio file is empty or too short to transcribe.");
    }

    const { client, mode } = createVertexGenAiClient();
    const languageCodes =
      language && language !== "auto" ? [language] : undefined;

    // 1. Primary path: Gemini 3.5 Transcribe with VERBATIM + wordTimestamp + diarization
    try {
      const response = await client.models.generateContent({
        model: "gemini-3.5-transcribe",
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: audioBytes.toString("base64"),
                },
              },
            ],
          },
        ],
        config: {
          audioTranscriptionConfig: {
            mode: AudioTranscriptionConfigMode.VERBATIM,
            wordTimestamp: true,
            diarization: enableDiarization,
            ...(languageCodes ? { languageCodes } : {}),
            ...(customVocabulary?.length ? { customVocabulary } : {}),
          },
        },
      });

      const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
      const extractedWords: TranscriptWord[] = [];
      let detectedLanguage = language !== "auto" ? language : "en";
      const textChunks: string[] = [];

      for (const part of candidateParts) {
        if (part.audioTranscription) {
          if (part.audioTranscription.languageCode) {
            detectedLanguage = part.audioTranscription.languageCode;
          }
          if (part.audioTranscription.text) {
            textChunks.push(part.audioTranscription.text);
          }
          if (Array.isArray(part.audioTranscription.words)) {
            extractedWords.push(
              ...normalizeWords(part.audioTranscription.words)
            );
          }
        }
        if (part.text) {
          textChunks.push(part.text);
        }
      }

      const fullText =
        textChunks.join(" ").trim() ||
        response.text?.trim() ||
        extractedWords.map((w) => w.text).join(" ");

      const words =
        extractedWords.length > 0
          ? extractedWords
          : interpolateWordsFromText(fullText);

      if (words.length > 0) {
        return {
          success: true,
          provider: mode === "vertexai" ? "vertex-ai" : "gemini-api",
          model: "gemini-3.5-transcribe",
          language: detectedLanguage,
          fullText,
          words,
          durationSeconds: words[words.length - 1]?.end ?? 0,
        };
      }
    } catch (err: any) {
      console.warn(
        "[TranscribeService] gemini-3.5-transcribe call failed, attempting gemini-2.5-flash fallback:",
        err?.message || String(err)
      );

      // 2. Fallback: Gemini 2.5 Flash audio multimodal JSON word timestamps
      try {
        const fallbackResp = await client.models.generateContent({
          model: "gemini-3.8-flash",
          contents: [
            {
              role: "user",
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: audioBytes.toString("base64"),
                  },
                },
                {
                  text: `Transcribe the spoken words accurately (ignoring background music/noise).
Return ONLY valid JSON with word-level timestamps in seconds:
{
  "language": "${language !== "auto" ? language : "en"}",
  "fullText": "complete transcript",
  "words": [
    { "text": "Hello", "start": 0.0, "end": 0.42, "speaker": "spk_0" }
  ]
}`,
                },
              ],
            },
          ],
        });

        const raw = fallbackResp.text || "";
        const match = raw.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as {
            language?: string;
            fullText?: string;
            words?: Array<{
              text?: string;
              start?: number;
              end?: number;
              speaker?: string;
            }>;
          };
          const words: TranscriptWord[] = (parsed.words ?? [])
            .map((w, idx) => ({
              id: `w_${idx}_${randomUUID().slice(0, 6)}`,
              text: String(w.text || "").trim(),
              start: Math.max(0, Number(w.start) || 0),
              end: Math.max((Number(w.start) || 0) + 0.05, Number(w.end) || 0.2),
              ...(w.speaker ? { speaker: w.speaker } : {}),
            }))
            .filter((w) => w.text.length > 0);

          if (words.length > 0) {
            return {
              success: true,
              provider: mode === "vertexai" ? "vertex-ai" : "gemini-api",
              model: "gemini-2.5-flash (fallback)",
              language: parsed.language || "en",
              fullText:
                parsed.fullText || words.map((w) => w.text).join(" "),
              words,
              durationSeconds: words[words.length - 1]?.end ?? 0,
              notice: `Fallback used because gemini-3.5-transcribe returned: ${err?.message || String(err)}`,
            };
          }
        }
      } catch (fallbackErr: any) {
        throw new Error(
          `Transcription failed on both gemini-3.5-transcribe (${err?.message || String(err)}) and fallback (${fallbackErr?.message || String(fallbackErr)})`
        );
      }
    }

    throw new Error("Transcription returned no recognizable speech words.");
  }
}

let activeProvider: TranscriptionProvider =
  new Gemini35VertexTranscriptionProvider();

export function getTranscriptionProvider(): TranscriptionProvider {
  return activeProvider;
}

export function setTranscriptionProvider(provider: TranscriptionProvider): void {
  activeProvider = provider;
}
