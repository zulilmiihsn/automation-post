async function uploadMedia(page, engine, logger, photoData) {
  const declared = Array.isArray(photoData) ? photoData : photoData ? [photoData] : [];
  if (declared.length === 0) {
    logger.method("SKIP", "marketplace.media.inputFiles", "photoData kosong");
    return;
  }

  const photoFiles = engine.resolvePhotoPaths(declared);
  if (photoFiles.length !== declared.length) {
    logger.method(
      "FAIL",
      "marketplace.media.inputFiles",
      `valid=${photoFiles.length};declared=${declared.length}`,
    );
    throw new Error(
      `Foto listing tidak lengkap di disk (${photoFiles.length}/${declared.length} valid). Perbaiki foto listing dulu.`,
    );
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
