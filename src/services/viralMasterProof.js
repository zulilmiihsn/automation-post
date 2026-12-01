const { isFacebookPostUrl, cleanFacebookPostUrl } = require("../utils/facebookPostUrl");

// Membaca bentuk feed yang diamati pada JSON Facebook. Perubahan bentuk menghasilkan data kosong.
function readFacebookMasterCandidates(data) {
  const candidates = [];
  function visit(value, depth = 0) {
    if (!value || typeof value !== "object" || depth > 80) return;
    if (value.__typename === "Story" && value.__isFeedUnit) {
      const actors = value.actors;
      candidates.push({
        postId: value.post_id,
        actor: Array.isArray(actors) && actors.length === 1 ? actors[0]?.name : null,
        text: value.comet_sections?.content?.story?.message?.text,
        creationTime: value.creation_time,
        permalink: value.permalink_url,
      });
      return;
    }
    for (const item of Object.values(value)) visit(item, depth + 1);
  }
  visit(data);
  return candidates;
}

// Hanya parsing satu respons timeline yang dikenal; sukses parsing tidak berarti riwayat lengkap.
function readFacebookTimelineResponse(requestName, body) {
  if (requestName !== "ProfileCometTimelineFeedRefetchQuery" || typeof body !== "string")
    return null;
  const lines = body
    .replace(/^for\s*\(;;\);\s*/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (!lines.length) return null;
  const candidates = [];
  try {
    for (const line of lines) candidates.push(...readFacebookMasterCandidates(JSON.parse(line)));
  } catch {
    return null;
  }
  return candidates;
}

// Pemeriksaan murni untuk data kandidat yang sudah diekstrak; belum dipakai oleh alur publish.
// Waktu Facebook berpresisi detik: detik yang sama dengan klik tidak membuktikan urutan.
function findProvenMaster(
  candidates,
  { actor, text, publishStartedAt, observedAt, beforePostIds },
) {
  if (
    !Array.isArray(candidates) ||
    typeof actor !== "string" ||
    !actor.trim() ||
    typeof text !== "string" ||
    !text.trim() ||
    !Number.isFinite(publishStartedAt) ||
    !Number.isFinite(observedAt) ||
    observedAt < publishStartedAt ||
    !Array.isArray(beforePostIds)
  )
    return null;

  const prior = new Set(beforePostIds.map(String));
  const matches = [];
  for (const candidate of candidates) {
    // Data kandidat yang belum tercatat harus lengkap sebelum bisa disisihkan.
    if (!candidate || typeof candidate.postId !== "string" || !candidate.postId) return null;
    if (prior.has(candidate.postId)) continue;
    if (typeof candidate.actor !== "string" || typeof candidate.text !== "string") return null;
    if (candidate.actor !== actor || candidate.text !== text) continue;
    if (
      !Number.isSafeInteger(candidate.creationTime) ||
      candidate.creationTime <= 0 ||
      !isFacebookPostUrl(candidate.permalink)
    )
      return null;
    const createdAt = candidate.creationTime * 1000;
    if (createdAt <= publishStartedAt || createdAt > observedAt) continue;
    matches.push({
      postId: candidate.postId,
      postUrl: cleanFacebookPostUrl(candidate.permalink),
      createdAt,
    });
  }
  return matches.length === 1 ? matches[0] : null;
}

module.exports = { findProvenMaster, readFacebookMasterCandidates, readFacebookTimelineResponse };
