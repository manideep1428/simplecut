import type { EffectPass, EffectUniformValue } from "@/effects/types";
import { FULLSCREEN_QUAD_VERTEX_SHADER } from "@/effects/lib/shaders";

function parseHexColorRgb(raw: string): [number, number, number] {
	const clean = raw.trim().replace(/^#/, "");
	if (clean.length === 3) {
		const r = Number.parseInt(clean[0] + clean[0], 16) / 255;
		const g = Number.parseInt(clean[1] + clean[1], 16) / 255;
		const b = Number.parseInt(clean[2] + clean[2], 16) / 255;
		return [r, g, b];
	}
	if (clean.length >= 6) {
		const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
		const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
		const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
		if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
			return [r, g, b];
		}
	}
	return [1, 1, 1];
}

interface PingPongBuffers {
	width: number;
	height: number;
	textures: [WebGLTexture, WebGLTexture];
	framebuffers: [WebGLFramebuffer, WebGLFramebuffer];
}

class WebGlShaderPipeline {
	private canvas: OffscreenCanvas | null = null;
	private gl: WebGLRenderingContext | null = null;
	private quadBuffer: WebGLBuffer | null = null;
	private programCache = new Map<string, WebGLProgram>();
	private inputTexture: WebGLTexture | null = null;
	private secondTexture: WebGLTexture | null = null;
	private pingPong: PingPongBuffers | null = null;
	private failed = false;

	isSupported(): boolean {
		if (this.failed) return false;
		if (typeof OffscreenCanvas === "undefined") return false;
		return this.ensureContext() !== null;
	}

	private ensureContext(): WebGLRenderingContext | null {
		if (this.gl) return this.gl;
		if (this.failed || typeof OffscreenCanvas === "undefined") return null;

		try {
			const canvas = new OffscreenCanvas(16, 16);
			const gl = canvas.getContext("webgl", {
				alpha: true,
				premultipliedAlpha: false,
				preserveDrawingBuffer: true,
			});
			if (!gl) {
				this.failed = true;
				return null;
			}
			const buffer = gl.createBuffer();
			if (!buffer) {
				this.failed = true;
				return null;
			}
			gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
			gl.bufferData(
				gl.ARRAY_BUFFER,
				new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
				gl.STATIC_DRAW,
			);

			this.canvas = canvas;
			this.gl = gl;
			this.quadBuffer = buffer;
			return gl;
		} catch {
			this.failed = true;
			return null;
		}
	}

	private compileProgram(
		gl: WebGLRenderingContext,
		fragmentSource: string,
	): WebGLProgram | null {
		const cached = this.programCache.get(fragmentSource);
		if (cached) return cached;

		const vs = this.compileShader(
			gl,
			gl.VERTEX_SHADER,
			FULLSCREEN_QUAD_VERTEX_SHADER,
		);
		const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
		if (!vs || !fs) return null;

		const program = gl.createProgram();
		if (!program) return null;
		gl.attachShader(program, vs);
		gl.attachShader(program, fs);
		gl.linkProgram(program);
		gl.deleteShader(vs);
		gl.deleteShader(fs);

		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			console.warn(
				"[WebGlShaderPipeline] Link error:",
				gl.getProgramInfoLog(program),
			);
			gl.deleteProgram(program);
			return null;
		}
		this.programCache.set(fragmentSource, program);
		return program;
	}

	private compileShader(
		gl: WebGLRenderingContext,
		type: number,
		source: string,
	): WebGLShader | null {
		const shader = gl.createShader(type);
		if (!shader) return null;
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
			console.warn(
				"[WebGlShaderPipeline] Shader compile error:",
				gl.getShaderInfoLog(shader),
			);
			gl.deleteShader(shader);
			return null;
		}
		return shader;
	}

	private createTexture(
		gl: WebGLRenderingContext,
		width: number,
		height: number,
	): WebGLTexture | null {
		const tex = gl.createTexture();
		if (!tex) return null;
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		if (width > 0 && height > 0) {
			gl.texImage2D(
				gl.TEXTURE_2D,
				0,
				gl.RGBA,
				width,
				height,
				0,
				gl.RGBA,
				gl.UNSIGNED_BYTE,
				null,
			);
		}
		return tex;
	}

	private ensurePingPong(
		gl: WebGLRenderingContext,
		width: number,
		height: number,
	): PingPongBuffers | null {
		if (
			this.pingPong &&
			this.pingPong.width === width &&
			this.pingPong.height === height
		) {
			return this.pingPong;
		}

		if (this.pingPong) {
			for (const tex of this.pingPong.textures) gl.deleteTexture(tex);
			for (const fbo of this.pingPong.framebuffers) gl.deleteFramebuffer(fbo);
		}

		const t0 = this.createTexture(gl, width, height);
		const t1 = this.createTexture(gl, width, height);
		const f0 = gl.createFramebuffer();
		const f1 = gl.createFramebuffer();
		if (!t0 || !t1 || !f0 || !f1) return null;

		gl.bindFramebuffer(gl.FRAMEBUFFER, f0);
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			t0,
			0,
		);
		gl.bindFramebuffer(gl.FRAMEBUFFER, f1);
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			t1,
			0,
		);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);

		this.pingPong = {
			width,
			height,
			textures: [t0, t1],
			framebuffers: [f0, f1],
		};
		return this.pingPong;
	}

	private uploadSourceTexture(
		gl: WebGLRenderingContext,
		unit: number,
		slot: "primary" | "secondary",
		source: TexImageSource,
	): WebGLTexture | null {
		let tex = slot === "primary" ? this.inputTexture : this.secondTexture;
		if (!tex) {
			tex = this.createTexture(gl, 0, 0);
			if (!tex) return null;
			if (slot === "primary") this.inputTexture = tex;
			else this.secondTexture = tex;
		}
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
		return tex;
	}

	private bindPassUniforms({
		gl,
		program,
		width,
		height,
		uniforms,
		hasSecondTexture,
	}: {
		gl: WebGLRenderingContext;
		program: WebGLProgram;
		width: number;
		height: number;
		uniforms: Record<string, EffectUniformValue>;
		hasSecondTexture: boolean;
	}) {
		const texLoc = gl.getUniformLocation(program, "u_texture");
		if (texLoc) gl.uniform1i(texLoc, 0);

		const altTexLoc = gl.getUniformLocation(program, "uFrame");
		if (altTexLoc) gl.uniform1i(altTexLoc, 0);

		if (hasSecondTexture) {
			const toLoc = gl.getUniformLocation(program, "u_toTexture");
			if (toLoc) gl.uniform1i(toLoc, 1);
		}

		const resLoc = gl.getUniformLocation(program, "u_resolution");
		if (resLoc) gl.uniform2f(resLoc, width, height);

		for (const [name, value] of Object.entries(uniforms)) {
			const loc = gl.getUniformLocation(program, name);
			if (!loc) continue;
			if (typeof value === "number") {
				gl.uniform1f(loc, value);
			} else if (typeof value === "string") {
				const [r, g, b] = parseHexColorRgb(value);
				gl.uniform3f(loc, r, g, b);
			} else if (Array.isArray(value)) {
				if (value.length === 2) gl.uniform2f(loc, value[0], value[1]);
				else if (value.length === 3) gl.uniform3f(loc, value[0], value[1], value[2]);
				else if (value.length >= 4)
					gl.uniform4f(loc, value[0], value[1], value[2], value[3]);
				else if (value.length === 1) gl.uniform1f(loc, value[0]);
			}
		}
	}

	private drawQuad(gl: WebGLRenderingContext, program: WebGLProgram) {
		const posLoc = gl.getAttribLocation(program, "a_position");
		gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
		gl.enableVertexAttribArray(posLoc);
		gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}

	applyPasses({
		source,
		width,
		height,
		passes,
	}: {
		source: TexImageSource;
		width: number;
		height: number;
		passes: EffectPass[];
	}): OffscreenCanvas | null {
		const shaderPasses = passes.filter((p) => Boolean(p.shaderSource));
		if (shaderPasses.length === 0) return null;

		const gl = this.ensureContext();
		if (!gl || !this.canvas) return null;

		const w = Math.max(1, Math.round(width));
		const h = Math.max(1, Math.round(height));
		if (this.canvas.width !== w || this.canvas.height !== h) {
			this.canvas.width = w;
			this.canvas.height = h;
		}
		gl.viewport(0, 0, w, h);

		const inputTex = this.uploadSourceTexture(gl, 0, "primary", source);
		if (!inputTex) return null;

		const needPingPong = shaderPasses.length > 1;
		const pp = needPingPong ? this.ensurePingPong(gl, w, h) : null;
		let readTexture = inputTex;

		for (let i = 0; i < shaderPasses.length; i++) {
			const pass = shaderPasses[i];
			if (!pass.shaderSource) continue;
			const program = this.compileProgram(gl, pass.shaderSource);
			if (!program) continue;

			const isLast = i === shaderPasses.length - 1;
			if (isLast || !pp) {
				gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			} else {
				const targetIdx = i % 2;
				gl.bindFramebuffer(gl.FRAMEBUFFER, pp.framebuffers[targetIdx]);
			}

			gl.useProgram(program);
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, readTexture);
			this.bindPassUniforms({
				gl,
				program,
				width: w,
				height: h,
				uniforms: pass.uniforms,
				hasSecondTexture: false,
			});
			this.drawQuad(gl, program);

			if (!isLast && pp) {
				readTexture = pp.textures[i % 2];
			}
		}

		return this.canvas;
	}

	applyTransition({
		fromSource,
		toSource,
		width,
		height,
		pass,
	}: {
		fromSource: TexImageSource;
		toSource: TexImageSource;
		width: number;
		height: number;
		pass: EffectPass;
	}): OffscreenCanvas | null {
		if (!pass.shaderSource) return null;
		const gl = this.ensureContext();
		if (!gl || !this.canvas) return null;

		const w = Math.max(1, Math.round(width));
		const h = Math.max(1, Math.round(height));
		if (this.canvas.width !== w || this.canvas.height !== h) {
			this.canvas.width = w;
			this.canvas.height = h;
		}
		gl.viewport(0, 0, w, h);

		const texA = this.uploadSourceTexture(gl, 0, "primary", fromSource);
		const texB = this.uploadSourceTexture(gl, 1, "secondary", toSource);
		if (!texA || !texB) return null;

		const program = this.compileProgram(gl, pass.shaderSource);
		if (!program) return null;

		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.useProgram(program);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, texA);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, texB);
		this.bindPassUniforms({
			gl,
			program,
			width: w,
			height: h,
			uniforms: pass.uniforms,
			hasSecondTexture: true,
		});
		this.drawQuad(gl, program);

		return this.canvas;
	}
}

export const webGlShaderPipeline = new WebGlShaderPipeline();
