const { FIELD_TRANSLATIONS } = require("../../core/constants");
const { resolveValueAliases } = require("./vehicleMapper");
const Health = require("../../core/selectorHealth");

function buildRegex(aliases) {
  return new RegExp(aliases.join("|"), "i");
}

class FieldFiller {
  constructor(page, engine, logger) {
    this.page = page;
    this.engine = engine;
    this.logger = logger;
  }

  async _findLabelInput(fieldName, inputSelector = 'input, textarea, [role="textbox"]') {
    const aliases = FIELD_TRANSLATIONS[fieldName] || [fieldName];
    const regex = buildRegex(aliases);
    const key = `marketplace.text.${fieldName}`;
    const container = this.page.locator("label").filter({ hasText: regex }).first();
    const field = container.locator(inputSelector).first();
    if (await field.isVisible().catch(() => false)) {
      Health.record(key, 0, 1);
      return { field, via: "label" };
    }
    Health.record(key, -1, 1);
    return { field: null, via: null };
  }

  async _findCombobox(fieldName) {
    const aliases = FIELD_TRANSLATIONS[fieldName] || [fieldName];
    const regex = buildRegex(aliases);
    const key = `marketplace.dropdown.${fieldName}`;
    const box = this.page.locator('label[role="combobox"]').filter({ hasText: regex }).first();
    if (await box.isVisible().catch(() => false)) {
      Health.record(key, 0, 1);
      return { box, via: "labelCombobox" };
    }
    Health.record(key, -1, 1);
    return { box: null, via: null };
  }

  async selectDropdown(fieldName, value) {
    if (!value) {
      this.logger.method("SKIP", `marketplace.dropdown.${fieldName}`, "value kosong");
      return true;
    }

    this.logger.info(`Memilih [${fieldName}] -> ${value}`);
    this.logger.method("TRY", `marketplace.dropdown.${fieldName}.labelCombobox`);

    const { box, via } = await this._findCombobox(fieldName);
    if (!box) {
      this.logger.error(`Dropdown [${fieldName}] tidak ditemukan`);
      this.logger.method("FAIL", `marketplace.dropdown.${fieldName}.labelCombobox`);
      return false;
    }
    await box.scrollIntoViewIfNeeded().catch(() => {});
    try {
      await box.click();
    } catch (error) {
      this.logger.warn(`Dropdown [${fieldName}] tidak bisa dibuka: ${error.message}`);
      return false;
    }
    this.logger.method("SUCCESS", `marketplace.dropdown.${fieldName}.${via}`);

    const valueAliases = resolveValueAliases(fieldName, value);
    this.logger.method("TRY", `marketplace.dropdown.${fieldName}.optionMatch`, `value=${value}`);
    let optionPolls = 0;
    let confirmationPolls = 0;
    const optionSelected = await this.engine.waitForCondition(
      () => {
        optionPolls++;
        return this.engine.selectFromDropdown(valueAliases);
      },
      3000,
      100,
    );

    const confirmed =
      optionSelected &&
      (await this.engine.waitForCondition(
        async () => {
          confirmationPolls++;
          const text = await box.innerText().catch(() => "");
          return valueAliases.some((alias) =>
            text.toLowerCase().includes(String(alias).toLowerCase()),
          );
        },
        3000,
        100,
      ));
    this.logger.method(
      "SUCCESS",
      `marketplace.dropdown.${fieldName}.polls`,
      `option=${optionPolls};confirmation=${confirmationPolls};confirmed=${Boolean(confirmed)}`,
    );
    if (!confirmed) {
      this.logger.warn(`Pilihan [${value}] pada [${fieldName}] tidak terkonfirmasi`);
      this.logger.method("FAIL", `marketplace.dropdown.${fieldName}.optionMatch`, `value=${value}`);
      await this.page.keyboard.press("Escape").catch(() => {});
      return false;
    }
    this.logger.method(
      "SUCCESS",
      `marketplace.dropdown.${fieldName}.optionMatch`,
      `value=${value}`,
    );
    return true;
  }

  async fillText(fieldName, value) {
    let actualValue = value;
    if (fieldName === "Jarak Tempuh" && (!actualValue || actualValue === "")) {
      actualValue = 300;
    }
    if (!actualValue) {
      this.logger.method("SKIP", `marketplace.text.${fieldName}`, "value kosong");
      return true;
    }

    this.logger.info(`Mengisi [${fieldName}] -> ${actualValue}`);
    this.logger.method("TRY", `marketplace.text.${fieldName}.labelField`);

    const { field, via } = await this._findLabelInput(fieldName);
    if (via) this.logger.method("SUCCESS", `marketplace.text.${fieldName}.labelField`);

    if (!field || !(await field.isVisible().catch(() => false))) {
      this.logger.error(`Field [${fieldName}] tidak ditemukan`);
      return false;
    }

    await field.scrollIntoViewIfNeeded().catch(() => {});
    if (fieldName === "Deskripsi") {
      const expected = actualValue.toString().replace(/\r\n/g, "\n");
      try {
        await this.engine.clearInput(field);
        await this.page.keyboard.type(expected, { delay: 12 });
        await this.engine.delay(400);
        const actual = await field.evaluate((el) =>
          ("value" in el ? el.value : el.textContent || "").replace(/\r\n/g, "\n"),
        );
        if (actual !== expected) throw new Error("Isi deskripsi tidak sesuai dengan data produk");
      } catch (error) {
        this.logger.error(`Gagal mengisi atau memverifikasi deskripsi: ${error.message}`);
        return false;
      }
    } else {
      await this.engine.clearInput(field);
      await this.page.keyboard.type(actualValue.toString(), { delay: 25 });
      await this.engine.delay(300, 800);
    }
    if (fieldName === "Label produk") {
      await this.page.keyboard.press("Enter");
    }
    this.logger.method("SUCCESS", `marketplace.text.${fieldName}.fill`);
    return true;
  }

  async fillLocation(loc) {
    this.logger.info(`Mengisi lokasi: ${loc}`);
    const aliases = FIELD_TRANSLATIONS.Lokasi || ["Lokasi", "Location", "Kota"];
    const regex = buildRegex(aliases);

    this.logger.method("TRY", "marketplace.location.labelField");
    const field = this.page.locator("label").filter({ hasText: regex }).locator("input").first();

    if (!(await field.isVisible().catch(() => false))) {
      this.logger.method("FAIL", "marketplace.location.labelField");
      this.logger.error("Field Lokasi tidak ditemukan");
      return false;
    }

    this.logger.method("SUCCESS", "marketplace.location.labelField");
    await field.scrollIntoViewIfNeeded().catch(() => {});
    await this.engine.clearInput(field);
    await this.page.keyboard.type(loc, { delay: 40 });

    const suggestion = this.page.locator('[role="option"]').first();
    this.logger.method("TRY", "marketplace.location.suggestion");
    try {
      await suggestion.waitFor({ state: "visible", timeout: 3000 });
      await suggestion.click();
      this.logger.method("SUCCESS", "marketplace.location.suggestion");
    } catch (_err) {
      this.logger.warn("Saran lokasi tidak muncul");
      this.logger.method("FAIL", "marketplace.location.suggestion");
      return false;
    }
    await this.engine.delay(600);
    return true;
  }
}

module.exports = FieldFiller;
