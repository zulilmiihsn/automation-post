const {
  getCategoryForMap,
  normalizeFieldValue,
  resolveValueAliases,
} = require("../src/services/marketplace/vehicleMapper");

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

test("keeps real legacy vehicle data and rejects conflicting aliases", () => {
  expect(getCategoryForMap("Kendaraan", { "Vehicle type": "Motorcycle" })).toBe("Sepeda Motor");
  expect(normalizeFieldValue("Jarak Tempuh", { mileage: 0 }, { Mileage: "0" })).toBe("0");
  expect(() => normalizeFieldValue("Jarak Tempuh", { mileage: 25 }, { Mileage: 26 })).toThrow(
    "Data listing bertentangan: Jarak Tempuh",
  );
});

test("never invents vehicle type, mileage, interior color, or condition", () => {
  expect(normalizeFieldValue("Jenis kendaraan", {})).toBeUndefined();
  expect(normalizeFieldValue("Jarak Tempuh", {})).toBeUndefined();
  expect(normalizeFieldValue("Warna interior", {}, { "Exterior colour": "Red" })).toBeUndefined();
  expect(normalizeFieldValue("Kondisi Kendaraan", { condition: "Bekas" })).toBeUndefined();
});
