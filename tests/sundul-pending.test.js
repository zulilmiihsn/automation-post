jest.mock("../src/web/services/database", () => {
  const Database = require("better-sqlite3");
  const db = new Database(":memory:");
  require("../src/web/services/databaseSchema").ensureSchema(db);
  return { db };
});

const service = require("../src/web/services/workspaceDataService");
const { db } = require("../src/web/services/database");

test("pending sundul blocks repeated attempts and completion records history atomically", () => {
  service.startMarketplaceRenewal("akun-test", "123", "Honda Beat", "Rp18.500.000");
  expect(service.getPendingMarketplaceRenewals("akun-test")).toMatchObject([
    { listing_key: "123", price_text: "Rp18.500.000" },
  ]);
  expect(() =>
    service.startMarketplaceRenewal("akun-test", "123", "Honda Beat", "Rp18.500.000"),
  ).toThrow("masih menunggu verifikasi");
  expect(service.getRecentMarketplaceRenewals("akun-test")).toHaveLength(0);
  service.completeMarketplaceRenewal("akun-test", "123", "Honda Beat");
  expect(service.getPendingMarketplaceRenewals("akun-test")).toHaveLength(0);
  expect(service.getRecentMarketplaceRenewals("akun-test")).toMatchObject([{ listing_key: "123" }]);
});

test("failed completion retains pending record", () => {
  service.startMarketplaceRenewal("akun-test", "456", "Honda Beat", "Rp18.500.000");
  expect(() => service.completeMarketplaceRenewal("akun-test", "456", "")).toThrow();
  expect(service.getPendingMarketplaceRenewals("akun-test")).toMatchObject([
    { listing_key: "456" },
  ]);
  expect(
    db
      .prepare("SELECT COUNT(*) AS count FROM marketplace_renewals WHERE listing_key = ?")
      .get("456").count,
  ).toBe(0);
});
