// Runs Tesseract (Apache 2.0) inside this browser. Images never leave the device.
// WebAssembly SIMD needs iOS 16.4 or later; older devices use the plain build.
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
const tell = (type, more) => self.postMessage({ type, ...more });
let ready;

function start() {
  ready ??= (async () => {
    tell("progress", { p: 0.05, label: "Loading the reader (first time only)" });
    const words = fetch("./eng.traineddata.gz").then((r) => {
      if (!r.ok) throw new Error("The reader's language file didn't load.");
      return r.arrayBuffer();
    }).then((b) => {
      // Some hosts unpack .gz files on the way, so look before unpacking.
      const head = new Uint8Array(b, 0, 2);
      return head[0] === 0x1f && head[1] === 0x8b ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer() : b;
    });
    importScripts(WebAssembly.validate(SIMD) ? "./tesseract-core-simd-lstm.wasm.js" : "./tesseract-core-lstm.wasm.js");
    const core = await self.TesseractCore({ TesseractProgress: (n) => tell("percent", { n }), print() {}, printErr() {} });
    core.FS.writeFile("./eng.traineddata", new Uint8Array(await words));
    const api = new core.TessBaseAPI();
    if (api.Init(null, "eng", 1, null) === -1) throw new Error("The reader didn't start.");
    return { core, api };
  })();
  return ready;
}

self.onmessage = async ({ data }) => {
  try {
    const { core, api } = await start();
    core.FS.writeFile("/input", new Uint8Array(data.png));
    const texts = [];
    for (const [i, mode] of data.modes.entries()) {
      tell("progress", { p: 0.3 + (0.7 * i) / data.modes.length, label: "Reading names" });
      api.SetPageSegMode(mode);
      if (api.SetImageFile(1, 0) === 1) throw new Error("That image couldn't be opened.");
      api.Recognize(null);
      texts.push(api.GetUTF8Text());
    }
    core.FS.unlink("/input");
    tell("done", { texts });
  } catch (e) { tell("error", { message: e?.message || "The reader stopped." }); }
};
