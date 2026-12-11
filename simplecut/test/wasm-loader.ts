// Test-only loader for wasm-bindgen "bundler" target packages (opencut-wasm).
//
// Those packages do `import * as wasm from "./pkg_bg.wasm"`, which bundlers
// (Turbopack) support but `bun test` does not. This plugin instantiates the
// module with its JS glue as the import object, matching what a bundler emits.
import { plugin } from "bun";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

plugin({
	name: "wasm-bindgen-bundler",
	setup(build) {
		build.onLoad({ filter: /_bg\.wasm$/ }, async ({ path }) => {
			const bytes = await readFile(path);
			const wasmModule = await WebAssembly.compile(bytes);

			const importObject: WebAssembly.Imports = {};
			for (const { module: specifier } of WebAssembly.Module.imports(wasmModule)) {
				if (importObject[specifier]) continue;
				importObject[specifier] = await import(join(dirname(path), specifier));
			}

			const instance = await WebAssembly.instantiate(wasmModule, importObject);
			return { exports: instance.exports, loader: "object" };
		});
	},
});
