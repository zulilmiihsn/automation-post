const {
  parseGroupNames,
  parseMemberCount,
  selectGroups,
} = require("../src/services/marketplace/groupSelector");

test.each([
  ["110.1K members", 110100],
  ["1.2M members", 1200000],
  ["110,1 rb anggota", 110100],
  ["1,5 jt anggota", 1500000],
  ["441 members", 441],
  ["1,200 members", 1200],
  ["1.200 anggota", 1200],
  ["2 thousand members", 2000],
  ["", 0],
])("parses %s as %s", (text, expected) => {
  expect(parseMemberCount(text)).toBe(expected);
});

test("discovers groups in batches and selects the actual largest match", async () => {
  const click = jest.fn().mockResolvedValue();
  const target = {
    isVisible: jest.fn().mockResolvedValue(true),
    getAttribute: jest.fn().mockResolvedValueOnce("false").mockResolvedValue("true"),
    scrollIntoViewIfNeeded: jest.fn().mockResolvedValue(),
    click,
  };
  const filter = jest.fn(() => ({ first: () => target }));
  const evaluateAll = jest
    .fn()
    .mockResolvedValue(["Berau A\n110.1K members", "Berau B\n1.2M members"]);
  const page = {
    locator: jest.fn((selector) => (selector.includes("listitem") ? { evaluateAll } : { filter })),
    getByText: jest.fn((name, options) => ({ name, options })),
    evaluate: jest.fn().mockResolvedValue(),
  };
  const engine = {
    delay: jest.fn().mockResolvedValue(),
    waitForCondition: jest.fn(async (fn) => fn()),
  };
  const logger = { info: jest.fn(), warn: jest.fn(), success: jest.fn(), method: jest.fn() };
  expect(await selectGroups(page, engine, logger, "berau", 1)).toEqual({ selected: 1, total: 1 });
  expect(evaluateAll).toHaveBeenCalledTimes(10);
  expect(page.getByText).toHaveBeenCalledWith("Berau B", { exact: true });
  expect(filter).toHaveBeenCalledWith({ has: { name: "Berau B", options: { exact: true } } });
  expect(click).toHaveBeenCalledTimes(1);
});

test("rejects malformed JSON group configuration instead of treating it as comma-separated names", () => {
  expect(parseGroupNames("Berau, Samarinda")).toEqual(["Berau", "Samarinda"]);
  expect(parseGroupNames('["Berau", "Samarinda"]')).toEqual(["Berau", "Samarinda"]);
  expect(() => parseGroupNames('["Berau", Samarinda]')).toThrow();
  expect(() => parseGroupNames('["Berau"')).toThrow();
  expect(() => parseGroupNames('["Berau", 3]')).toThrow();
});
