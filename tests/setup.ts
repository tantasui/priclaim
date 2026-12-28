import { readFile } from "node:fs/promises";

// The Anoma WASM is loaded with fetch(file://…), which Node does not support.
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith("file:")) return real(input, init);
  return new Response(await readFile(new URL(url)), { headers: { "content-type": "application/wasm" } });
};
