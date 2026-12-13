import { requestJson } from "./http";

export const listingsApi = {
  getListings: () =>
    requestJson("/api/listings", { parseError: false }, "Failed to fetch listings"),

  getPhotoHealth: () =>
    requestJson(
      "/api/listings/photo-health",
      { parseError: false },
      "Failed to fetch photo health",
    ),

  deletePhoto: (photo) =>
    requestJson("/api/photos", { method: "DELETE", body: { photo } }, "Failed to delete photo"),

  createListing: (data) =>
    requestJson("/api/listings", { method: "POST", body: data }, "Failed to create listing"),

  updateListing: (id, data) =>
    requestJson(`/api/listings/${id}`, { method: "PUT", body: data }, "Failed to update listing"),

  deleteListing: (id) =>
    requestJson(`/api/listings/${id}`, { method: "DELETE" }, "Failed to delete listing"),

  bulkUpdateListings: (ids, updates) =>
    requestJson(
      "/api/listings/bulk-update",
      { method: "POST", body: { ids, updates } },
      "Failed to bulk update listings",
    ),

  bulkDeleteListings: (ids) =>
    requestJson(
      "/api/listings/bulk-delete",
      { method: "POST", body: { ids } },
      "Failed to bulk delete listings",
    ),

  trashListings: (ids) =>
    requestJson(
      "/api/listings/trash",
      { method: "POST", body: { ids } },
      "Failed to trash listings",
    ),

  restoreTrash: (trashIds) =>
    requestJson(
      "/api/listings/restore",
      { method: "POST", body: { trashIds } },
      "Failed to restore listings",
    ),

  listTrash: (limit = 100) =>
    requestJson(
      `/api/listings/trash?limit=${limit}`,
      { parseError: false },
      "Failed to fetch trash",
    ),

  deleteTrashPermanent: (trashIds) =>
    requestJson(
      "/api/listings/trash/delete",
      { method: "POST", body: { trashIds } },
      "Failed to delete trash",
    ),

  listOrphans: () =>
    requestJson("/api/photos/orphans", { parseError: false }, "Failed to scan orphans"),

  cleanOrphans: (limit = 200) =>
    requestJson(
      "/api/photos/clean",
      { method: "POST", body: { limit } },
      "Failed to clean orphans",
    ),

  generateTags: (data) =>
    requestJson(
      "/api/listings/generate-tags",
      { method: "POST", body: data },
      "Failed to generate tags",
    ),

  generateFields: (data) =>
    requestJson(
      "/api/listings/generate-fields",
      { method: "POST", body: data },
      "Failed to generate fields",
    ),

  uploadPhotos: (formData) =>
    requestJson("/api/upload", { method: "POST", body: formData }, "Failed to upload photos"),

  cloneToAppliance: (data = {}) =>
    requestJson(
      "/api/listings/clone-to-appliance",
      { method: "POST", body: data },
      "Failed to clone listings",
    ),

  suggestPrice: (data) =>
    requestJson(
      "/api/listings/suggest-price",
      { method: "POST", body: data },
      "Failed to suggest price",
    ),

  detectDuplicates: (title) =>
    requestJson(
      "/api/listings/detect-duplicates",
      { method: "POST", body: { title }, parseError: false },
      "Failed to detect duplicates",
    ),

  resetFailedListings: () =>
    requestJson(
      "/api/listings/reset-failed",
      { method: "POST", parseError: false },
      "Failed to reset failed listing statuses",
    ),
};
