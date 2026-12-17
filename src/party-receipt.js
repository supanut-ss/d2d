export async function readReceipt(file, onStatus) {
  if (file.size > 20 * 1024 * 1024) throw new Error("ไฟล์ต้องมีขนาดไม่เกิน 20 MB");
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  let pdf, worker;
  try {
    if (isPdf) {
      const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }] = await Promise.all([
        import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?worker&url"),
      ]);
      GlobalWorkerOptions.workerSrc = workerUrl;
      pdf = getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
      const documentPdf = await pdf.promise;
      if (documentPdf.numPages > 10) throw new Error("เลือกบิล PDF ไม่เกิน 10 หน้า");
      const pages = [];
      for (let number = 1; number <= documentPdf.numPages; number++) {
        const page = await documentPdf.getPage(number);
        const content = await page.getTextContent();
        let text = content.items.map(item => (item.str ?? "") + (item.hasEOL ? "\n" : " ")).join("");
        if (text.trim().length < 15) {
          worker ??= await startOcr();
          const canvas = document.createElement("canvas");
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(2, 2200 / Math.max(base.width, base.height)) });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({ canvas, viewport }).promise;
          text = (await worker.recognize(canvas)).data.text;
        }
        pages.push(text);
      }
      return pages.join("\n");
    }
    if (!file.type.startsWith("image/") && !/\.(jpe?g|png|webp|bmp|gif|tiff?)$/i.test(file.name)) {
      throw new Error("กรุณาเลือกไฟล์รูปภาพหรือ PDF");
    }
    worker = await startOcr();
    const { data } = await worker.recognize(file);
    return data.text;
  } finally {
    await Promise.allSettled([worker?.terminate(), pdf?.destroy()]);
  }

  async function startOcr() {
    onStatus("กำลังเตรียมอ่านบิลภาษาไทยและอังกฤษ…");
    const { createWorker } = await import("tesseract.js");
    return createWorker(["tha", "eng"], 1, {
      logger: ({ status, progress }) => {
        if (status === "recognizing text") onStatus("กำลังอ่านบิล " + Math.round(progress * 100) + "%");
      },
    });
  }
}
