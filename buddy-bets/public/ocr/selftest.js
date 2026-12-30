// Deployment check: reads a sample picture with the live reader. Not loaded by the app.
(async () => {
  const out = document.createElement("pre");
  out.id = "selftest";
  const finish = (t) => { out.textContent = t; document.body.append(out); };
  try {
    const png = await (await fetch("/ocr/sample.png")).arrayBuffer();
    const w = new Worker("/ocr/reader.js");
    w.onmessage = ({ data }) => { if (data.type === "done") finish(data.texts[0]); if (data.type === "error") finish(`error: ${data.message}`); };
    w.onerror = (e) => finish(`error: ${e.message}`);
    w.postMessage({ png, modes: [6] }, [png]);
  } catch (e) { finish(`error: ${e.message}`); }
})();
