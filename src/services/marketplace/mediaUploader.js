async function uploadMedia(page, engine, logger, photoData) {
  if (!photoData) {
    logger.method("SKIP", "marketplace.media.inputFiles", "photoData kosong");
    return;
  }

  const photoFiles = engine.resolvePhotoPaths(Array.isArray(photoData) ? photoData : [photoData]);
  if (photoFiles.length === 0) {
    logger.method("SKIP", "marketplace.media.inputFiles", "tidak ada file valid");
    const given = Array.isArray(photoData) ? photoData.length : 1;
    if (given > 0) {
      throw new Error(
        `Foto listing tak ada di disk (${given} path, 0 valid). Perbaiki foto listing dulu.`,
      );
    }
    return;
  }

  logger.info(`Mengunggah ${photoFiles.length} foto...`);

  logger.method("TRY", "marketplace.media.inputFiles", `count=${photoFiles.length}`);
  const fileInput = page.locator('input[type="file"][accept*="image"]').first();
  await fileInput.setInputFiles(photoFiles);
  logger.method("SUCCESS", "marketplace.media.inputFiles", `count=${photoFiles.length}`);

  // Pastikan semua pratinjau foto sudah siap sebelum formulir diterbitkan.
  let previewPolls = 0;
  const uploaded = await engine.waitForCondition(async () => {
    previewPolls++;
    return page.evaluate((expected) => {
      const confirmed = new Set();
      for (const element of document.querySelectorAll("[aria-label]")) {
        const label = element.getAttribute("aria-label") || "";
        const match = label.match(/^(?:remove photo|hapus foto)\s+(\d+)\s+(?:of|dari)\s+(\d+)$/i);
        if (match && Number(match[2]) === expected) confirmed.add(Number(match[1]));
      }
      const isUploading = /uploading|mengunggah/i.test(document.body.innerText);
      return confirmed.size === expected && !isUploading;
    }, photoFiles.length);
  }, 30000);

  logger.method(
    "SUCCESS",
    "marketplace.media.polls",
    `count=${previewPolls};confirmed=${Boolean(uploaded)}`,
  );
  if (!uploaded) {
    logger.method("FAIL", "marketplace.media.previewReady");
    throw new Error("Batas waktu unggah foto habis; pratinjau belum terkonfirmasi.");
  } else {
    logger.info("Foto berhasil diunggah.");
    logger.method("SUCCESS", "marketplace.media.previewReady");
  }
}

module.exports = { uploadMedia };
