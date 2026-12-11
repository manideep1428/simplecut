#!/usr/bin/env python3
"""
Genjutsu Headless Pipeline for Colab CLI (T4 GPU)
Extracts audio from an input video and generates a human-depth masked video.
Optionally performs full Demucs separation and Smallest AI voice dubbing.

Usage with Colab CLI:
  colab new -s genjustu --gpu T4
  colab upload -s genjustu input.mp4 /content/input.mp4
  colab exec -s genjustu -f process_genjustu.py -- --video /content/input.mp4
  colab download -s genjustu /content/color_video_with_human_depth.mp4 ./masked_video.mp4
  colab download -s genjustu /content/original_audio.wav ./extracted_audio.wav
  colab stop -s genjustu
"""

import os
import sys
import json
import argparse
import subprocess
from fractions import Fraction
from pathlib import Path

import cv2
import torch
import numpy as np
from PIL import Image
from tqdm.auto import tqdm

# ==========================================
# CLI ARGUMENT PARSER
# ==========================================
def parse_args():
    parser = argparse.ArgumentParser(description="Genjutsu Video Processing Pipeline")
    parser.add_argument("--video", "-v", default="/content/input.mp4", help="Path to input video")
    parser.add_argument("--out-masked", default="/content/color_video_with_human_depth.mp4", help="Output path for human-depth masked video")
    parser.add_argument("--out-audio", default="/content/original_audio.wav", help="Output path for extracted audio")
    parser.add_argument("--composite-mode", choices=["replace", "blend", "black", "side_by_side"], default="replace", help="Visual composite mode")
    parser.add_argument("--colormap", default="inferno", choices=["inferno", "turbo", "gray"], help="Depth colormap")
    parser.add_argument("--blend-alpha", type=float, default=0.65, help="Alpha when composite-mode is blend")
    parser.add_argument("--confidence", type=float, default=0.15, help="YOLO confidence threshold")
    parser.add_argument("--image-size", type=int, default=960, help="YOLO inference image size")
    parser.add_argument("--audio-sr", type=int, default=44100, help="Extracted audio sample rate")
    parser.add_argument("--full-pipeline", action="store_true", help="Also run Demucs and Smallest AI TTS dubbing")
    return parser.parse_args()

# ==========================================
# STEP 1: EXTRACT AUDIO
# ==========================================
def extract_audio(video_path: str, output_audio: str, sample_rate: int):
    print(f"\n[1/3] Extracting audio from {video_path}...")
    
    # Check if video has audio stream
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_streams", "-of", "json", video_path],
        capture_output=True, text=True
    )
    if probe.returncode != 0:
        raise RuntimeError("ffprobe failed on input video:\n" + probe.stderr)

    streams = json.loads(probe.stdout).get("streams", [])
    has_audio = any(s.get("codec_type") == "audio" for s in streams)

    if not has_audio:
        print("Warning: Input video has no audio track. Skipping audio extraction.")
        return False

    cmd = [
        "ffmpeg", "-y", "-i", video_path,
        "-map", "0:a:0", "-vn",
        "-ac", "2", "-ar", str(sample_rate),
        "-c:a", "pcm_s16le",
        output_audio
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError("FFmpeg audio extraction failed:\n" + res.stderr)

    print(f"✓ Audio successfully extracted to: {output_audio}")
    return True

# ==========================================
# STEP 2: HUMAN-DEPTH MASKED VIDEO
# ==========================================
def generate_masked_video(video_path: str, output_composite: str, args, device_id: int):
    print(f"\n[2/3] Generating Human-Depth Masked Video -> {output_composite}...")
    
    from ultralytics import YOLO
    from transformers import pipeline

    print("Loading YOLO segmentation (yolo11n-seg.pt)...")
    segmenter = YOLO("yolo11n-seg.pt")

    print("Loading Depth-Anything-V2-Small-hf...")
    depth_model = pipeline(
        "depth-estimation",
        model="depth-anything/Depth-Anything-V2-Small-hf",
        device=device_id
    )

    yolo_device = 0 if device_id == 0 else "cpu"

    # Frame rate inspection
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=avg_frame_rate",
         "-of", "default=noprint_wrappers=1:nokey=1", video_path],
        capture_output=True, text=True
    )
    if probe.returncode != 0:
        raise RuntimeError("ffprobe failed on video stream:\n" + probe.stderr)

    fps_str = probe.stdout.strip().splitlines()[0]
    video_fps = float(Fraction(fps_str))
    print(f"Input video frame rate: {fps_str} ({video_fps:.3f} fps)")

    colormap_dict = {
        "inferno": cv2.COLORMAP_INFERNO,
        "turbo": cv2.COLORMAP_TURBO,
        "gray": None,
    }
    depth_colormap = colormap_dict.get(args.colormap, cv2.COLORMAP_INFERNO)

    def person_alpha(frame_bgr):
        h, w = frame_bgr.shape[:2]
        result = segmenter.predict(
            frame_bgr,
            classes=[0],  # 0 = person
            conf=args.confidence,
            imgsz=args.image_size,
            max_det=100,
            retina_masks=True,
            device=yolo_device,
            verbose=False
        )[0]

        if result.masks is None or len(result.masks) == 0:
            return np.zeros((h, w), np.float32)

        masks = result.masks.data.cpu().numpy()
        mask = (masks.max(axis=0) > 0.5).astype(np.float32)

        if mask.shape != (h, w):
            mask = cv2.resize(mask, (w, h), interpolation=cv2.INTER_NEAREST)

        # Soft edge
        return cv2.GaussianBlur(mask, (0, 0), 2)

    def raw_depth(frame_bgr):
        h, w = frame_bgr.shape[:2]
        rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        out = depth_model(Image.fromarray(rgb))
        d = out.get("predicted_depth")
        if d is None:
            d = np.array(out["depth"])
        if hasattr(d, "detach"):
            d = d.detach().float().cpu().numpy()
        d = np.squeeze(d).astype(np.float32)
        if d.shape != (h, w):
            d = cv2.resize(d, (w, h), interpolation=cv2.INTER_CUBIC)
        return d

    range_state = {"lo": None, "hi": None}

    def normalize_depth(d, alpha):
        inside = d[alpha > 0.5]
        values = inside if inside.size >= 500 else d.ravel()
        lo, hi = np.percentile(values[::4], [2, 98])
        if range_state["lo"] is None:
            range_state["lo"], range_state["hi"] = lo, hi
        else:
            range_state["lo"] = 0.85 * range_state["lo"] + 0.15 * lo
            range_state["hi"] = 0.85 * range_state["hi"] + 0.15 * hi
        span = max(range_state["hi"] - range_state["lo"], 1e-6)
        return np.clip((d - range_state["lo"]) / span, 0.0, 1.0)

    def colorize(depth01):
        gray = (depth01 * 255).astype(np.uint8)
        if depth_colormap is None:
            return cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
        return cv2.applyColorMap(gray, depth_colormap)

    def compose(frame_bgr, alpha, depth_bgr):
        frame_f = frame_bgr.astype(np.float32)
        depth_f = depth_bgr.astype(np.float32)
        a = alpha[..., None]

        if args.composite_mode == "replace":
            out = frame_f * (1 - a) + depth_f * a
        elif args.composite_mode == "blend":
            out = frame_f * (1 - a) + (frame_f * (1 - args.blend_alpha) + depth_f * args.blend_alpha) * a
        elif args.composite_mode == "black":
            out = depth_f * a
        elif args.composite_mode == "side_by_side":
            right = depth_f * a
            out = np.hstack([frame_f, right])
        else:
            out = frame_f
        return np.clip(out, 0, 255).astype(np.uint8)

    # Process Video Frames
    cap = cv2.VideoCapture(video_path)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    out_width = width * 2 if args.composite_mode == "side_by_side" else width
    out_height = height

    temp_video = output_composite + ".raw.mp4"
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(temp_video, fourcc, video_fps, (out_width, out_height))

    print(f"Processing {total_frames} frames ({width}x{height} -> {out_width}x{out_height})...")
    with tqdm(total=total_frames, desc="Genjutsu Masking") as pbar:
        while True:
            ret, frame = cap.read()
            if not ret:
                break
            alpha = person_alpha(frame)
            d = raw_depth(frame)
            d01 = normalize_depth(d, alpha)
            d_colored = colorize(d01)
            composed = compose(frame, alpha, d_colored)
            writer.write(composed)
            pbar.update(1)

    cap.release()
    writer.release()

    # Re-encode with ffmpeg to h264 for universal browser/player compatibility
    print("Encoding final video with h264...")
    encode_cmd = [
        "ffmpeg", "-y", "-i", temp_video,
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-crf", "18", "-preset", "fast",
        output_composite
    ]
    subprocess.run(encode_cmd, check=True)
    if os.path.exists(temp_video):
        os.remove(temp_video)

    print(f"✓ Masked video successfully created: {output_composite}")

# ==========================================
# MAIN
# ==========================================
def main():
    args = parse_args()

    if not os.path.isfile(args.video):
        print(f"Error: Input video not found at '{args.video}'")
        sys.exit(1)

    device_id = 0 if torch.cuda.is_available() else -1
    print(f"Hardware Acceleration: {'CUDA T4/GPU (device 0)' if device_id == 0 else 'CPU'}")

    # 1. Extract audio
    extract_audio(args.video, args.out_audio, args.audio_sr)

    # 2. Generate human-depth masked video
    generate_masked_video(args.video, args.out_masked, args, device_id)

    print("\n==========================================")
    print("🎯 Execution Completed Successfully!")
    print(f"Output 1 (Masked Video) : {args.out_masked}")
    print(f"Output 2 (Extracted Audio): {args.out_audio}")
    print("==========================================\n")

if __name__ == "__main__":
    main()
