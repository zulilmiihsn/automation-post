const {
  MAX_THREADS_PER_SYNC,
  THREAD_ROW_JS,
  THREAD_SCROLL_JS,
  collectThreadRows,
} = require("../src/services/chatThread");

function row(index) {
  return {
    buyer: `Pembeli ${index}`,
    topic: `Honda Beat 2020 ${index}`,
    line: `thread-${index}`,
  };
}

function pageWithBatches(batches, scrollResults) {
  let rowCall = 0;
  let scrollCall = 0;
  return {
    evaluate: jest.fn(async (fn) => {
      if (fn === THREAD_ROW_JS) {
        const batch = batches[Math.min(rowCall, batches.length - 1)] || [];
        rowCall++;
        return batch;
      }
      if (fn === THREAD_SCROLL_JS) {
        const result = scrollResults[Math.min(scrollCall, scrollResults.length - 1)];
        scrollCall++;
        return result;
      }
      return null;
    }),
    mouse: { wheel: jest.fn(async () => {}) },
  };
}

describe("chat inbox pagination", () => {
  test("collects 30 unique rows across scroll batches", async () => {
    const first = Array.from({ length: 15 }, (_, index) => row(index));
    const second = Array.from({ length: 15 }, (_, index) => row(index + 15));
    const page = pageWithBatches([first, second], [{ scrolled: true }]);

    const rows = await collectThreadRows(page, 30, { waitMs: 0 });

    expect(MAX_THREADS_PER_SYNC).toBe(30);
    expect(rows).toHaveLength(30);
    expect(new Set(rows.map((item) => item.line)).size).toBe(30);
    expect(page.mouse.wheel).not.toHaveBeenCalled();
  });

  test("deduplicates rows that stay mounted while scrolling", async () => {
    const rows = Array.from({ length: 10 }, (_, index) => row(index));
    const page = pageWithBatches([rows, rows], [{ scrolled: true }]);

    const result = await collectThreadRows(page, 30, {
      waitMs: 0,
      stagnantLimit: 2,
      maxAttempts: 3,
    });

    expect(result).toHaveLength(10);
  });

  test("does not fall back to mouse wheel when the thread container cannot scroll", async () => {
    const first = Array.from({ length: 10 }, (_, index) => row(index));
    const second = Array.from({ length: 10 }, (_, index) => row(index + 10));
    const page = pageWithBatches([first, second], [{ scrolled: false }, { scrolled: true }]);

    const rows = await collectThreadRows(page, 20, { waitMs: 0 });

    expect(rows).toHaveLength(20);
    expect(page.mouse.wheel).not.toHaveBeenCalled();
  });

  test("THREAD_ROW_JS strips Unread/Belum dibaca badge, accepts non-year titles, and scopes to [role=main]", () => {
    const originalDocument = global.document;
    const makeEl = (text) => ({
      tagName: "DIV",
      innerText: text,
      getAttribute: () => null,
    });
    const main = {
      querySelectorAll: () => [
        makeEl("Belum dibaca\nAfrizal\n \n · 2019 Yamaha NMax\nDi teluk kah\n4 Des"),
        makeEl("Unread\nBudi\n · Honda Scoopy Mulus\nReady?\n1m"),
      ],
    };
    global.document = {
      querySelector: (selector) => (selector === '[role="main"]' ? main : null),
      querySelectorAll: () => [makeEl("Samarinda\n · Dalam 65 km")],
    };
    try {
      const rows = THREAD_ROW_JS({ max: 10 });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ buyer: "Afrizal", topic: "2019 Yamaha NMax" });
      expect(rows[1]).toMatchObject({ buyer: "Budi", topic: "Honda Scoopy Mulus" });
    } finally {
      global.document = originalDocument;
    }
  });
});
