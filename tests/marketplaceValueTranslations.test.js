const { resolveValueAliases } = require("../src/services/marketplace/vehicleMapper");

test.each([
  ["Jenis kendaraan", "Sepeda Motor", "Motorcycle"],
  ["Jenis kendaraan", "Motorcycle", "Sepeda Motor"],
  ["Jenis bahan bakar", "Bensin", "Petrol"],
  ["Jenis bahan bakar", "Petrol", "Bensin"],
  ["Transmisi", "Otomatis", "Automatic transmission"],
  ["Transmisi", "Automatic transmission", "Transmisi Otomatis"],
  ["Transmisi", "Manual", "Manual transmission"],
  ["Warna eksterior", "Merah", "Red"],
])("%s: translates %s to include %s", (field, input, expected) => {
  expect(resolveValueAliases(field, input)).toContain(expected);
});

test("red does not include pink", () => {
  expect(resolveValueAliases("Warna eksterior", "Merah")).not.toContain("Merah Muda");
  expect(resolveValueAliases("Warna eksterior", "Merah")).not.toContain("Pink");
});
