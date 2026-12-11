import type { EffectLicence } from "@/effects/types";

export const FIRST_PARTY_MIT_LICENCE: EffectLicence = {
	name: "Simple Cut Built-in GLSL / Filter Assets",
	spdx: "MIT",
	sourceUrl: "internal://simplecut/src/effects/lib/shaders.ts",
	notes: "Authored for Simple Cut; permitted for commercial redistribution.",
};

export const BLUR_PREVIEW_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_sigma;
uniform vec2 u_direction;
varying vec2 v_uv;

void main() {
  vec2 texel = (1.0 / max(vec2(1.0), u_resolution)) * u_direction * max(1.0, u_sigma);
  vec4 acc = texture2D(u_texture, v_uv) * 0.227027;
  acc += texture2D(u_texture, clamp(v_uv + texel * 1.384615, 0.0, 1.0)) * 0.316216;
  acc += texture2D(u_texture, clamp(v_uv - texel * 1.384615, 0.0, 1.0)) * 0.316216;
  acc += texture2D(u_texture, clamp(v_uv + texel * 3.230769, 0.0, 1.0)) * 0.070270;
  acc += texture2D(u_texture, clamp(v_uv - texel * 3.230769, 0.0, 1.0)) * 0.070270;
  gl_FragColor = acc;
}
`;

export const FULLSCREEN_QUAD_VERTEX_SHADER = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

export const VIGNETTE_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_intensity;
uniform float u_softness;
varying vec2 v_uv;

void main() {
  vec4 base = texture2D(u_texture, v_uv);
  vec2 centered = v_uv - 0.5;
  float aspect = u_resolution.x / max(1.0, u_resolution.y);
  centered.x *= aspect;
  float dist = length(centered);
  float outer = mix(0.85, 0.45, clamp(u_intensity, 0.0, 1.0));
  float inner = max(0.05, outer - mix(0.15, 0.65, clamp(u_softness, 0.0, 1.0)));
  float mask = smoothstep(outer, inner, dist);
  float vig = mix(1.0 - clamp(u_intensity, 0.0, 1.0) * 0.92, 1.0, mask);
  gl_FragColor = vec4(base.rgb * vig, base.a);
}
`;

export const COLOR_ADJUST_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_temperature;
varying vec2 v_uv;

void main() {
  vec4 tex = texture2D(u_texture, v_uv);
  vec3 color = tex.rgb;
  color += u_brightness * 0.5;
  color = (color - 0.5) * u_contrast + 0.5;
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = mix(vec3(luma), color, u_saturation);
  color.r += u_temperature * 0.12;
  color.b -= u_temperature * 0.12;
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), tex.a);
}
`;

export const MONOCHROME_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform float u_intensity;
uniform float u_contrast;
varying vec2 v_uv;

void main() {
  vec4 tex = texture2D(u_texture, v_uv);
  float gray = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
  vec3 bw = vec3(clamp((gray - 0.5) * u_contrast + 0.5, 0.0, 1.0));
  gl_FragColor = vec4(mix(tex.rgb, bw, clamp(u_intensity, 0.0, 1.0)), tex.a);
}
`;

export const SHARPEN_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_amount;
varying vec2 v_uv;

void main() {
  vec2 px = 1.0 / max(vec2(1.0), u_resolution);
  vec4 c = texture2D(u_texture, v_uv);
  vec3 n = texture2D(u_texture, v_uv + vec2(0.0, -px.y)).rgb;
  vec3 s = texture2D(u_texture, v_uv + vec2(0.0, px.y)).rgb;
  vec3 e = texture2D(u_texture, v_uv + vec2(px.x, 0.0)).rgb;
  vec3 w = texture2D(u_texture, v_uv + vec2(-px.x, 0.0)).rgb;
  vec3 sharpened = c.rgb * (1.0 + 4.0 * u_amount) - (n + s + e + w) * u_amount;
  gl_FragColor = vec4(clamp(sharpened, 0.0, 1.0), c.a);
}
`;

export const FILM_GRAIN_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_intensity;
uniform float u_size;
varying vec2 v_uv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec4 c = texture2D(u_texture, v_uv);
  vec2 cell = floor(v_uv * u_resolution / max(1.0, u_size));
  float n = hash12(cell + fract(u_time * 37.0) * 97.0) - 0.5;
  vec3 grain = c.rgb + n * clamp(u_intensity, 0.0, 1.0) * 0.45;
  gl_FragColor = vec4(clamp(grain, 0.0, 1.0), c.a);
}
`;

export const FLASH_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform float u_time;
uniform float u_intensity;
uniform float u_speed;
uniform vec3 u_color;
varying vec2 v_uv;

void main() {
  vec4 c = texture2D(u_texture, v_uv);
  float pulse = pow(0.5 + 0.5 * sin(u_time * u_speed * 6.28318), 3.0);
  float amount = clamp(u_intensity, 0.0, 1.0) * pulse;
  gl_FragColor = vec4(mix(c.rgb, u_color, amount * 0.85), c.a);
}
`;

export const SCANLINES_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_intensity;
uniform float u_density;
varying vec2 v_uv;

void main() {
  vec4 c = texture2D(u_texture, v_uv);
  float line = 0.5 + 0.5 * sin((v_uv.y * u_resolution.y / max(1.0, u_density) + u_time * 4.0) * 3.14159);
  float darken = 1.0 - clamp(u_intensity, 0.0, 1.0) * 0.45 * line;
  gl_FragColor = vec4(c.rgb * darken, c.a);
}
`;

export const NEON_GLOW_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_intensity;
uniform float u_radius;
varying vec2 v_uv;

void main() {
  vec2 px = (u_radius / 200.0) * (1.0 / max(vec2(1.0), u_resolution)) * 40.0;
  vec4 c = texture2D(u_texture, v_uv);
  vec3 bloom = vec3(0.0);
  bloom += texture2D(u_texture, clamp(v_uv + vec2(px.x, 0.0), 0.0, 1.0)).rgb;
  bloom += texture2D(u_texture, clamp(v_uv - vec2(px.x, 0.0), 0.0, 1.0)).rgb;
  bloom += texture2D(u_texture, clamp(v_uv + vec2(0.0, px.y), 0.0, 1.0)).rgb;
  bloom += texture2D(u_texture, clamp(v_uv - vec2(0.0, px.y), 0.0, 1.0)).rgb;
  bloom *= 0.25;
  vec3 bright = max(vec3(0.0), bloom - 0.35) * clamp(u_intensity, 0.0, 1.5) * 1.6;
  gl_FragColor = vec4(clamp(c.rgb + bright, 0.0, 1.0), c.a);
}
`;

export const GLITCH_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform float u_time;
uniform float u_intensity;
uniform float u_speed;
varying vec2 v_uv;

float hash(float n) {
  return fract(sin(n) * 43758.5453123);
}

void main() {
  float t = floor(u_time * max(1.0, u_speed * 20.0));
  float band = floor(v_uv.y * 28.0);
  float bandRand = hash(band + t * 13.7);
  float gate = step(1.0 - clamp(u_intensity, 0.0, 1.0) * 0.65, bandRand);
  float jitter = (hash(band * 3.1 + t) - 0.5) * 0.14 * clamp(u_intensity, 0.0, 1.0) * gate;
  float chromaShift = clamp(u_intensity, 0.0, 1.0) * (0.012 + 0.016 * abs(sin(u_time * max(1.0, u_speed * 15.0))));

  vec2 uvR = clamp(vec2(v_uv.x + jitter + chromaShift, v_uv.y), 0.0, 1.0);
  vec2 uvG = clamp(vec2(v_uv.x + jitter, v_uv.y), 0.0, 1.0);
  vec2 uvB = clamp(vec2(v_uv.x + jitter - chromaShift, v_uv.y), 0.0, 1.0);

  float r = texture2D(u_texture, uvR).r;
  float g = texture2D(u_texture, uvG).g;
  float b = texture2D(u_texture, uvB).b;
  float a = texture2D(u_texture, uvG).a;
  gl_FragColor = vec4(r, g, b, a);
}
`;

export const RGB_SPLIT_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform float u_intensity;
uniform float u_angle;
varying vec2 v_uv;

void main() {
  float rad = radians(u_angle);
  vec2 dir = vec2(cos(rad), sin(rad)) * clamp(u_intensity, 0.0, 1.0) * 0.035;
  float r = texture2D(u_texture, clamp(v_uv + dir, 0.0, 1.0)).r;
  vec4 center = texture2D(u_texture, v_uv);
  float b = texture2D(u_texture, clamp(v_uv - dir, 0.0, 1.0)).b;
  gl_FragColor = vec4(r, center.g, b, center.a);
}
`;

export const CHROMATIC_ABERRATION_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform float u_intensity;
varying vec2 v_uv;

void main() {
  vec2 fromCenter = v_uv - 0.5;
  vec2 offset = fromCenter * clamp(u_intensity, 0.0, 1.0) * 0.06;
  float r = texture2D(u_texture, clamp(v_uv + offset, 0.0, 1.0)).r;
  vec4 center = texture2D(u_texture, v_uv);
  float b = texture2D(u_texture, clamp(v_uv - offset, 0.0, 1.0)).b;
  gl_FragColor = vec4(r, center.g, b, center.a);
}
`;

export const UV_TRANSFORM_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec2 u_scale;
uniform vec2 u_offset;
uniform float u_rotate;
uniform float u_opacity;
varying vec2 v_uv;

void main() {
  // Compute in screen Y-down pixel coordinates to match FrameDescriptor transforms.
  vec2 offsetNorm = u_offset / max(vec2(1.0), u_resolution);
  vec2 p = vec2(v_uv.x - 0.5, 0.5 - v_uv.y) - offsetNorm;
  float aspect = u_resolution.x / max(1.0, u_resolution.y);
  p.x *= aspect;
  float rad = radians(-u_rotate);
  float cs = cos(rad);
  float sn = sin(rad);
  vec2 rot = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
  rot.x /= aspect;
  vec2 scaled = (rot / max(vec2(0.01), u_scale));
  vec2 sampleUv = vec2(scaled.x + 0.5, 0.5 - scaled.y);
  if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec4 c = texture2D(u_texture, sampleUv);
  gl_FragColor = vec4(c.rgb, c.a * clamp(u_opacity, 0.0, 1.0));
}
`;

export const CROSSFADE_TRANSITION_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform sampler2D u_toTexture;
uniform float u_progress;
varying vec2 v_uv;

void main() {
  vec4 a = texture2D(u_texture, v_uv);
  vec4 b = texture2D(u_toTexture, v_uv);
  gl_FragColor = mix(a, b, clamp(u_progress, 0.0, 1.0));
}
`;

export const WIPE_LEFT_TRANSITION_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform sampler2D u_toTexture;
uniform float u_progress;
uniform float u_softness;
varying vec2 v_uv;

void main() {
  float p = clamp(u_progress, 0.0, 1.0);
  float edge = mix(0.002, 0.15, clamp(u_softness, 0.0, 1.0));
  float mask = smoothstep(p - edge, p + edge, 1.0 - v_uv.x);
  vec4 a = texture2D(u_texture, v_uv);
  vec4 b = texture2D(u_toTexture, v_uv);
  gl_FragColor = mix(b, a, mask);
}
`;

export const SLIDE_LEFT_TRANSITION_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform sampler2D u_toTexture;
uniform float u_progress;
varying vec2 v_uv;

void main() {
  float p = clamp(u_progress, 0.0, 1.0);
  float shiftedX = v_uv.x + p;
  if (shiftedX <= 1.0) {
    gl_FragColor = texture2D(u_texture, vec2(shiftedX, v_uv.y));
  } else {
    gl_FragColor = texture2D(u_toTexture, vec2(shiftedX - 1.0, v_uv.y));
  }
}
`;

export const ZOOM_TRANSITION_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform sampler2D u_toTexture;
uniform float u_progress;
uniform float u_intensity;
varying vec2 v_uv;

void main() {
  float p = clamp(u_progress, 0.0, 1.0);
  float zoomAmount = mix(1.0, 1.0 + clamp(u_intensity, 0.2, 2.0) * 1.4, p);
  vec2 uvA = (v_uv - 0.5) / zoomAmount + 0.5;
  vec2 uvB = (v_uv - 0.5) * mix(1.6, 1.0, p) + 0.5;
  vec4 a = texture2D(u_texture, clamp(uvA, 0.0, 1.0));
  vec4 b = texture2D(u_toTexture, clamp(uvB, 0.0, 1.0));
  gl_FragColor = mix(a, b, smoothstep(0.15, 0.85, p));
}
`;

export const GLITCH_CUT_TRANSITION_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform sampler2D u_toTexture;
uniform float u_progress;
uniform float u_intensity;
varying vec2 v_uv;

float hash(float n) {
  return fract(sin(n) * 43758.5453123);
}

void main() {
  float p = clamp(u_progress, 0.0, 1.0);
  float burst = sin(p * 3.14159);
  float band = floor(v_uv.y * 24.0);
  float disp = (hash(band + floor(p * 30.0)) - 0.5) * 0.22 * burst * clamp(u_intensity, 0.1, 1.0);
  vec2 uv = clamp(vec2(v_uv.x + disp, v_uv.y), 0.0, 1.0);
  vec4 a = vec4(
    texture2D(u_texture, clamp(uv + vec2(0.02 * burst, 0.0), 0.0, 1.0)).r,
    texture2D(u_texture, uv).g,
    texture2D(u_texture, clamp(uv - vec2(0.02 * burst, 0.0), 0.0, 1.0)).b,
    1.0
  );
  vec4 b = vec4(
    texture2D(u_toTexture, clamp(uv + vec2(0.02 * burst, 0.0), 0.0, 1.0)).r,
    texture2D(u_toTexture, uv).g,
    texture2D(u_toTexture, clamp(uv - vec2(0.02 * burst, 0.0), 0.0, 1.0)).b,
    1.0
  );
  gl_FragColor = mix(a, b, smoothstep(0.35, 0.65, p));
}
`;
