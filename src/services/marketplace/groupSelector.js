function parseMemberCount(text) {
  if (!text) return 0;
  const match = String(text)
    .toLowerCase()
    .match(/(\d+(?:[.,]\d+)*)\s*(million|thousand|jt|rb|m|k)?\b/);
  if (!match) return 0;
  const unit = match[2];
  const digits =
    !unit && /^\d{1,3}(?:[.,]\d{3})+$/.test(match[1])
      ? match[1].replace(/[.,]/g, "")
      : match[1].replace(",", ".");
  const num = Number(digits);
  if (!Number.isFinite(num)) return 0;
  if (["jt", "m", "million"].includes(unit)) return num * 1000000;
  if (["rb", "k", "thousand"].includes(unit)) return num * 1000;
  return num;
}

function parseGroupNames(targetGroups) {
  if (!targetGroups) return [];
  try {
    if (Array.isArray(targetGroups)) return targetGroups;
    if (typeof targetGroups === "string") {
      const t = targetGroups.trim();
      if (t.startsWith("[") && t.endsWith("]")) return JSON.parse(t);
      return t
        .split(",")
        .map((g) => g.trim())
        .filter((g) => g);
    }
  } catch (_e) {
    return String(targetGroups)
      .split(",")
      .map((g) => g.trim())
      .filter((g) => g);
  }
  return [];
}

async function discoverGroups(page, engine, logger, groupNames) {
  const discovered = new Map();

  for (let i = 0; i < 10; i++) {
    const items = await page
      .locator('div[role="checkbox"], div[role="button"], [role="listitem"]')
      .evaluateAll((elements) => elements.map((element) => element.innerText || ""));

    for (const text of items) {
      if (!text) continue;

      const lines = text
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l);
      if (lines.length >= 2) {
        const name = lines[0];
        const info = lines[1];

        const matches = groupNames.some((kw) => name.toLowerCase().includes(kw.toLowerCase()));

        if (matches && !discovered.has(name)) {
          discovered.set(name, {
            name,
            members: parseMemberCount(info),
            rawText: info,
          });
        }
      }
    }

    await page.evaluate(() => window.scrollBy(0, 1000));
    await engine.delay(200, 300);
  }

  return discovered;
}

async function selectGroups(page, engine, logger, targetGroups, maxLimit = 20) {
  const groupNames = parseGroupNames(targetGroups);
  if (groupNames.length === 0) return { selected: 0, total: 0 };

  logger.info(`Fase Penemuan: Mencari grup dengan kata kunci: ${groupNames.join(", ")}`);

  // Kumpulkan grup yang cocok sebelum menentukan urutan berdasarkan jumlah anggota.
  const discoveredGroups = await discoverGroups(page, engine, logger, groupNames);

  const sorted = Array.from(discoveredGroups.values())
    .sort((a, b) => b.members - a.members)
    .slice(0, maxLimit);

  if (sorted.length === 0) {
    logger.warn("Tidak ada grup yang ditemukan sesuai keyword.");
    return { selected: 0, total: 0 };
  }

  logger.success(
    `Ditemukan ${discoveredGroups.size} grup. Memilih Top ${sorted.length} terbesar...`,
  );

  // Hitung grup sebagai terpilih hanya setelah checkbox terkonfirmasi.
  let selectedCount = 0;
  for (const group of sorted) {
    try {
      logger.method("TRY", "marketplace.group.select", `group=${group.name};attempt=1`);
      const item = page
        .locator('div[role="checkbox"], div[role="button"]')
        .filter({ has: page.getByText(group.name, { exact: true }) })
        .first();
      await item.scrollIntoViewIfNeeded();
      const isChecked = (await item.getAttribute("aria-checked")) === "true";
      if (!isChecked) {
        await item.click({ force: true });
        let polls = 0;
        const checked = await engine.waitForCondition(
          async () => {
            polls++;
            return (await item.getAttribute("aria-checked")) === "true";
          },
          2000,
          100,
        );
        logger.method(
          "SUCCESS",
          "marketplace.group.confirmationPolls",
          `group=${group.name};count=${polls};confirmed=${Boolean(checked)}`,
        );
        if (!checked) throw new Error("checkbox tidak terkonfirmasi");
      } else {
        logger.method("SUCCESS", "marketplace.group.alreadyChecked", `group=${group.name}`);
      }
      selectedCount++;
      logger.success(
        `[${selectedCount}/${sorted.length}] Terpilih: ${group.name} (${group.rawText})`,
      );
    } catch (error) {
      logger.warn(`Gagal memilih grup ${group.name}: ${error.message}`);
      throw error;
    }
  }

  logger.info(`Selesai memilih grup. Total terpilih: ${selectedCount}`);
  return { selected: selectedCount, total: sorted.length };
}

module.exports = {
  parseMemberCount,
  parseGroupNames,
  discoverGroups,
  selectGroups,
};
