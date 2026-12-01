const { normalizeThreadsPostUrl, getThreadsReplyAccountUsername } = require("./threadsReplies");
const { verifyThreadsReplyPublication } = require("./threadsReplyProof");
const { inspectThreadsReaction } = require("./threadsInteraction");
const { getReplyBaseline } = require("../web/services/threadsInteractionStore");

// No planner, composer, submit, retry or reservation creation is reachable here.
async function checkThreadsInteraction(page, row) {
  const target = normalizeThreadsPostUrl(row.post_url);
  const username = row.expected_username;
  if (!target || !/^[a-z0-9._]{1,30}$/i.test(username || ""))
    throw new Error("Identitas atau target pengiriman lama tidak lengkap.");
  if (!["like", "repost", "comment"].includes(row.action))
    throw new Error("Aksi pemeriksaan tidak valid.");
  const baseline = row.action === "comment" ? getReplyBaseline(row) : null;
  if (
    row.action === "comment" &&
    (baseline === null || !Number.isFinite(Date.parse(row.submitted_at)))
  )
    throw new Error("Baseline atau waktu submit lama tidak tersedia; periksa manual.");
  await page.goto(target, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.locator('a[href*="/post/"] time[datetime]').first().waitFor({ timeout: 20000 });
  const column = page.getByRole("region", { name: "Column body", exact: true });
  if ((await column.count()) === 1)
    await column.locator('[contenteditable="true"][role="textbox"]').waitFor({ timeout: 25000 });
  if ((await getThreadsReplyAccountUsername(page)).toLowerCase() !== username.toLowerCase())
    throw new Error("Akun browser berbeda dari identitas saat pengiriman.");
  let result;
  if (row.action === "comment") {
    const proof = await verifyThreadsReplyPublication(page, {
      target,
      username,
      text: row.comment_text,
      beforeUrls: baseline,
      submittedAt: row.submitted_at,
    });
    result = { verified: Boolean(proof.replyUrl), replyUrl: proof.replyUrl, message: proof.reason };
  } else {
    const active = await inspectThreadsReaction(page, { target, action: row.action });
    result = {
      verified: active,
      replyUrl: null,
      message: active
        ? "Status aktif terlihat pada target. Tidak ada aksi yang dikirim ulang."
        : "Status aktif belum terlihat. Hasil tetap belum pasti; tidak ada aksi yang dikirim ulang.",
    };
  }
  if ((await getThreadsReplyAccountUsername(page)).toLowerCase() !== username.toLowerCase())
    throw new Error("Akun berubah selama pemeriksaan; hasil tidak disimpan.");
  return result;
}
module.exports = { checkThreadsInteraction };
