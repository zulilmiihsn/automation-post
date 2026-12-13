import { requestJson } from "./http";

export const groupsApi = {
  getGroups: () => requestJson("/api/groups", { parseError: false }, "Failed to fetch groups"),

  addGroup: (data) =>
    requestJson(
      "/api/groups",
      { method: "POST", body: data, parseError: false },
      "Failed to add group",
    ),

  updateGroup: (id, data) =>
    requestJson(
      `/api/groups/${id}`,
      { method: "PUT", body: data, parseError: false },
      "Failed to update group",
    ),

  deleteGroup: (id) =>
    requestJson(
      `/api/groups/${id}`,
      { method: "DELETE", parseError: false },
      "Failed to delete group",
    ),

  toggleGroup: (id, isActive) =>
    requestJson(
      `/api/groups/${id}/toggle`,
      { method: "POST", body: { isActive }, parseError: false },
      "Failed to toggle group",
    ),

  activateGroupExclusive: (id) =>
    requestJson(
      `/api/groups/${id}/activate-exclusive`,
      { method: "POST", headers: { "Content-Type": "application/json" }, parseError: false },
      "Failed to activate group exclusively",
    ),

  addGroupListing: (groupId, listingId) =>
    requestJson(
      `/api/groups/${groupId}/listings`,
      { method: "POST", body: { listingId }, parseError: false },
      "Failed to add listing to group",
    ),

  removeGroupListing: (groupId, listingId) =>
    requestJson(
      `/api/groups/${groupId}/listings/${listingId}`,
      { method: "DELETE", parseError: false },
      "Failed to remove listing from group",
    ),
};
