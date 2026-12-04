// wrangler turns a .wasm import into a compiled WebAssembly.Module (tool-runner-wasm.ts)
declare module "*.wasm" {
  const compiledModule: WebAssembly.Module;
  export default compiledModule;
}
