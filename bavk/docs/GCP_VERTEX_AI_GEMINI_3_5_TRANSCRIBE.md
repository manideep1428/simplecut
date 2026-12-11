# GCP Vertex AI Setup for Gemini 3.5 Transcribe (`gemini-3.5-transcribe`) & Bunny Storage

This project uses **`gemini-3.5-transcribe`** on **Google Cloud Vertex AI** inside `bavk/transcribe-service.ts` for word-level timestamps, speaker diarization (up to 8 speakers), and built-in noise/music handling (no separate voice-isolation API needed).

Only the compact **16 kHz mono audio file** (`audio_16k.mp3`, ~14 MB/hour) is ever sent to Vertex AI—never the raw 4K source video.

---

## 1. Google Cloud Project Setup

1. **Enable the Vertex AI API** in your GCP project:
   ```bash
   gcloud services enable aiplatform.googleapis.com --project YOUR_PROJECT_ID
   ```
2. **Grant IAM Role to your Service Account** (the one in `bavk/client_secrets.json` or `GOOGLE_APPLICATION_CREDENTIALS`):
   - Required role: **`Vertex AI User`** (`roles/aiplatform.user`)
   - Optional (only if passing `gs://` Cloud Storage URIs for >18 MB audio): **`Storage Object Viewer`** (`roles/storage.objectViewer`)
   ```bash
   gcloud projects add-iam-policy-binding YOUR_PROJECT_ID \
     --member="serviceAccount:YOUR_SA_EMAIL" \
     --role="roles/aiplatform.user"
   ```
3. **Verify `gemini-3.5-transcribe` model access** in Vertex AI Model Garden / Publisher Models in your selected region (for example `us-central1` or `global`).

---

## 2. Environment Variables (`bavk/.env`)

```env
# --- Google Cloud Vertex AI ---
GOOGLE_APPLICATION_CREDENTIALS=./client_secrets.json
GOOGLE_CLOUD_PROJECT=your-gcp-project-id
VERTEX_LOCATION=us-central1

# Optional Gemini Studio / Fallback API key
GOOGLE_CLOUD_API_KEY=...
GEMINI_API_KEY=...

# --- Bunny Storage & CDN (Server-only; never expose AccessKey to browser) ---
BUNNY_STORAGE_ZONE=your-storage-zone-name
BUNNY_STORAGE_ACCESS_KEY=your-storage-zone-rw-password
BUNNY_STORAGE_REGION=de
BUNNY_CDN_URL=https://your-pull-zone.b-cdn.net
BUNNY_ORIGINAL_RETENTION_DAYS=30

# Optional for direct browser PUT (Bunny Storage S3-compatible API):
BUNNY_S3_ACCESS_KEY_ID=your-bunny-s3-key
BUNNY_S3_SECRET_ACCESS_KEY=your-bunny-s3-secret

# Optional for Bunny Stream TUS resumable video uploads:
BUNNY_STREAM_LIBRARY_ID=123456
BUNNY_STREAM_API_KEY=your-stream-api-key
```

---

## 3. How `bavk/transcribe-service.ts` Calls Vertex AI

Using `@google/genai`:

```ts
import { AudioTranscriptionConfigMode, GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({
  vertexai: true,
  project: process.env.GOOGLE_CLOUD_PROJECT,
  location: process.env.VERTEX_LOCATION || "us-central1",
  googleAuthOptions: {
    keyFilename: process.env.GOOGLE_APPLICATION_CREDENTIALS,
  },
});

const response = await ai.models.generateContent({
  model: "gemini-3.5-transcribe",
  contents: [
    {
      role: "user",
      parts: [
        {
          inlineData: {
            mimeType: "audio/mpeg", // 16 kHz mono speech audio
            data: audioBase64,
          },
        },
      ],
    },
  ],
  config: {
    audioTranscriptionConfig: {
      mode: AudioTranscriptionConfigMode.VERBATIM, // Required when wordTimestamp is true
      wordTimestamp: true,
      diarization: true,
      languageCodes: ["en-US"], // Omit for auto-detection
    },
  },
});

// Word timings live on candidate parts -> part.audioTranscription.words
```

### Important Vertex AI Notes
- **`VERBATIM` vs `SMART`**: `wordTimestamp: true` and `diarization: true` require `AudioTranscriptionConfigMode.VERBATIM`. (`SMART` strips filler words and does not emit word offsets.)
- **Fallback safety**: If `gemini-3.5-transcribe` is not yet enabled on a GCP project, `bavk/transcribe-service.ts` automatically falls back to `gemini-2.5-flash` with JSON word-timing output and records a `notice` field in the response.
- **Keep `client_secrets.json` and `BUNNY_STORAGE_ACCESS_KEY` strictly on `bavk`**: `simplecut` proxies `/api/media/*` and `/api/captions/*` through Next.js routes without ever shipping server credentials to the browser.
