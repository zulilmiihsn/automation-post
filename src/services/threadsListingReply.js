const { LISTING_PROMO_REPLY } = require("./threadsContent");
const { normalizeThreadsPostUrl } = require("./threadsReplies");
const { performThreadsInteraction } = require("./threadsInteraction");

// Listing publishing is explicitly authorized separately from the research agent.
// Reuse its durable reservation and reply proof; never retry an ambiguous send.
async function replyToThreadsListing({ page, post, expectedUsername }) {
  const target = normalizeThreadsPostUrl(post?.post_url);
  if (
    post?.status !== "published" ||
    !Number.isSafeInteger(post.listing_id) ||
    post.listing_id <= 0 ||
    typeof post.account_id !== "string" ||
    !post.account_id ||
    !target ||
    typeof expectedUsername !== "string" ||
    !/^[a-z0-9._]{1,30}$/i.test(expectedUsername)
  ) {
    throw new Error(
      "Listing belum terverifikasi atau identitas pengirim tidak tersedia; balasan promosi tidak dikirim.",
    );
  }
  const author = decodeURIComponent(new URL(target).pathname.split("/")[1].slice(1));
  if (author.toLowerCase() !== expectedUsername.toLowerCase()) {
    throw new Error("Posting listing bukan milik akun terpilih; balasan promosi tidak dikirim.");
  }
  return performThreadsInteraction({
    page,
    accountId: post.account_id,
    expectedUsername,
    action: "reply",
    target,
    text: LISTING_PROMO_REPLY,
    canAct: () => true,
  });
}

module.exports = { replyToThreadsListing };
