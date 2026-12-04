// The QuickJS WebAssembly, bundled by wrangler as a compiled module (its default rule for .wasm
// imports: CompiledWasm), so the Worker never fetches or compiles it at request time. Loaded only
// through tool-runner.ts loadBundledQuickJsWasm; Node (vitest) cannot import a .wasm file.
import quickJsWasm from "../node_modules/@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.wasm";

export default quickJsWasm;
