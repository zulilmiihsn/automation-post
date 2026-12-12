const {
  FIELD_MAP,
  CATEGORY_TRANSLATIONS,
  CONDITION_TRANSLATIONS,
  VALUE_TRANSLATIONS,
} = require("../../core/constants");

const CRITICAL_FIELDS = new Set([
  "Jenis kendaraan",
  "Tahun",
  "Merek",
  "Model",
  "Kategori",
  "Kondisi",
]);

const DUPLICATE_ALIASES = new Set([
  "Year",
  "Make",
  "Mileage",
  "Exterior colour",
  "Warna Eksterior",
  "Fuel type",
  "Transmission",
  "Vehicle type",
  "Warna dalam",
]);

const LEGACY_LISTING_FIELDS = {
  Tahun: "year",
  Merek: "make",
  Model: "model",
  "Jarak Tempuh": "mileage",
  Warna: "color",
  "Warna eksterior": "color",
  "Jenis bahan bakar": "fuel",
  Transmisi: "transmission",
};

const ATTRIBUTE_ALIASES = {
  "Jenis kendaraan": ["Vehicle type"],
  Tahun: ["Year"],
  Merek: ["Make"],
  "Jarak Tempuh": ["Mileage"],
  "Warna eksterior": ["Warna Eksterior", "Exterior colour"],
  "Warna interior": ["Warna dalam"],
  "Jenis bahan bakar": ["Fuel type"],
  Transmisi: ["Transmission"],
};

function getCategoryForMap(category, attributes = {}) {
  if (category === "Kendaraan") {
    const jenis = normalizeFieldValue("Jenis kendaraan", {}, attributes);
    const vehicleCategory = resolveValueAliases("Jenis kendaraan", jenis).find((alias) =>
      Object.hasOwn(FIELD_MAP, alias),
    );
    if (vehicleCategory) return vehicleCategory;
  }
  return category;
}

function mapConditionToVehicle(condition) {
  const knownConditions = new Map([
    ["luar biasa baik", "Luar biasa baik"],
    ["sangat baik", "Sangat baik"],
    ["baik", "Baik"],
    ["bekas - baik", "Baik"],
    ["used - good", "Baik"],
    ["cukup", "Cukup"],
    ["bekas - cukup", "Cukup"],
    ["used - fair", "Cukup"],
    ["buruk", "Buruk"],
  ]);
  return knownConditions.get(
    String(condition ?? "")
      .trim()
      .toLowerCase(),
  );
}

function normalizeFieldValue(fieldName, listing, attributes = {}) {
  const values = [
    attributes[fieldName],
    ...(ATTRIBUTE_ALIASES[fieldName] ?? []).map((alias) => attributes[alias]),
    Object.hasOwn(LEGACY_LISTING_FIELDS, fieldName)
      ? listing[LEGACY_LISTING_FIELDS[fieldName]]
      : undefined,
    fieldName === "Kondisi Kendaraan" ? mapConditionToVehicle(listing.condition) : undefined,
  ].filter(
    (value) =>
      (typeof value === "number" && Number.isFinite(value)) ||
      (typeof value === "string" && value.trim()),
  );
  const [value, ...alternates] = values;
  if (value === undefined) return undefined;

  const equivalent = new Set(
    resolveValueAliases(fieldName, value).map((alias) => alias.toLowerCase()),
  );
  if (alternates.some((other) => !equivalent.has(String(other).trim().toLowerCase()))) {
    throw new Error(`Data listing bertentangan: ${fieldName}.`);
  }
  return value;
}

function resolveValueAliases(fieldName, value) {
  if (value === undefined || value === null || value === "") return [];
  const translations =
    fieldName === "Kategori"
      ? CATEGORY_TRANSLATIONS
      : fieldName === "Kondisi"
        ? CONDITION_TRANSLATIONS
        : VALUE_TRANSLATIONS;
  const input = String(value).trim();
  const entry = Object.entries(translations).find(([key, aliases]) =>
    [key, ...aliases].some((alias) => alias.toLowerCase() === input.toLowerCase()),
  );
  if (!entry) return [input];
  return [...new Set([input, entry[0], ...entry[1]])];
}

function isCriticalField(fieldName) {
  return CRITICAL_FIELDS.has(fieldName);
}

function isDuplicateAlias(fieldName) {
  return DUPLICATE_ALIASES.has(fieldName);
}

function getMappedFields(categoryForMap, category) {
  if (Object.hasOwn(FIELD_MAP, categoryForMap)) return FIELD_MAP[categoryForMap];
  return Object.hasOwn(FIELD_MAP, category) ? FIELD_MAP[category] : [];
}

module.exports = {
  CRITICAL_FIELDS,
  getCategoryForMap,
  mapConditionToVehicle,
  normalizeFieldValue,
  resolveValueAliases,
  isCriticalField,
  isDuplicateAlias,
  getMappedFields,
};
