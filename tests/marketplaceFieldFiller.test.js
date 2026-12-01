const FieldFiller = require("../src/services/marketplace/fieldFiller");

function setup({ option = true, selectedText = "Tahun 2018" } = {}) {
  const box = {
    scrollIntoViewIfNeeded: jest.fn().mockResolvedValue(),
    click: jest.fn().mockResolvedValue(),
    innerText: jest.fn().mockResolvedValue(selectedText),
  };
  const page = {
    keyboard: { type: jest.fn().mockResolvedValue(), press: jest.fn().mockResolvedValue() },
  };
  const engine = {
    selectFromDropdown: jest.fn().mockResolvedValue(option),
    waitForCondition: jest.fn(async (fn) => fn()),
    delay: jest.fn().mockResolvedValue(),
    clearInput: jest.fn().mockResolvedValue(),
  };
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), method: jest.fn() };
  const filler = new FieldFiller(page, engine, logger);
  filler._findCombobox = jest.fn().mockResolvedValue({ box, via: "labelCombobox" });
  return { filler, box, engine, page };
}

test("selects an available option and confirms its value without fixed delays", async () => {
  const { filler, engine } = setup();
  expect(await filler.selectDropdown("Tahun", "2018")).toBe(true);
  expect(engine.selectFromDropdown).toHaveBeenCalled();
  expect(engine.delay).not.toHaveBeenCalled();
});

test("fails without typing or Enter when the dropdown option is missing", async () => {
  const { filler, page } = setup({ option: false, selectedText: "Tahun" });
  expect(await filler.selectDropdown("Tahun", "2018")).toBe(false);
  expect(page.keyboard.type).not.toHaveBeenCalled();
  expect(page.keyboard.press).not.toHaveBeenCalledWith("Enter");
  expect(page.keyboard.press).toHaveBeenCalledWith("Escape");
});

test("does not attempt to select when opening the dropdown fails", async () => {
  const { filler, box, engine } = setup();
  box.click.mockRejectedValue(new Error("blocked"));
  expect(await filler.selectDropdown("Tahun", "2018")).toBe(false);
  expect(engine.selectFromDropdown).not.toHaveBeenCalled();
});

test.each([
  ["complete", "first line\nsecond line", true],
  ["truncated", "first line", false],
])("description %s is checked against the actual field value", async (_name, actual, expected) => {
  const { filler, page, engine } = setup();
  const field = {
    isVisible: jest.fn().mockResolvedValue(true),
    scrollIntoViewIfNeeded: jest.fn().mockResolvedValue(),
    evaluate: jest.fn().mockResolvedValue(actual),
  };
  filler._findLabelInput = jest.fn().mockResolvedValue({ field, via: "label" });
  expect(await filler.fillText("Deskripsi", "first line\nsecond line")).toBe(expected);
  expect(engine.clearInput).toHaveBeenCalledWith(field);
  expect(page.keyboard.type).toHaveBeenCalledWith("first line\nsecond line", { delay: 12 });
});
