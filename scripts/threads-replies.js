#!/usr/bin/env node
require("dotenv").config();
const path = require("node:path");
const DataService = require("../src/web/services/dataService");
const { openThreadsSession } = require("../src/services/threadsBrowser");
const {
  getThreadsReplyAccountUsername,
  normalizeThreadsPostUrl,
  readVisibleReplies,
} = require("../src/services/threadsReplies");

async function main() {
  const raw = process.argv.find((arg) => arg.startsWith("--post-id="))?.slice(10);
  const postId = Number(raw);
  if (!Number.isSafeInteger(postId) || postId <= 0) throw new Error("ID posting tidak valid.");
  const post = DataService.getThreadsPost(postId);
  if (!post || post.status !== "published" || !normalizeThreadsPostUrl(post.post_url))
    throw new Error("Posting terverifikasi tidak ditemukan.");
  const account = DataService.getThreadsAccount(post.account_id);
  const legacy = post.account_id === "threads" && !account;
  if (!legacy && (!account || !account.linked || !account.is_active))
    throw new Error("Akun Threads tidak aktif atau belum login.");
  const profile = legacy ? "profiles/threads" : account.profile;
  const root = path.resolve(__dirname, "..");
  const profileDir = path.isAbsolute(profile) ? profile : path.join(root, profile);
  let session;
  try {
    session = await openThreadsSession({
      profileDir,
      accountName: account?.name || "Threads",
      retryLogin: false,
    });
    const username = await getThreadsReplyAccountUsername(session.page);
    if (!username) throw new Error("Tidak dapat memastikan identitas akun Threads.");
    const result = await readVisibleReplies(session.page, post.post_url, username);
    DataService.saveThreadsReplies(postId, result.replies, result.status, result.message);
    console.log(
      `[THREADS] Pemeriksaan selesai: ${result.replies.length} balasan terlihat. ${result.message}`,
    );
  } catch (error) {
    DataService.saveThreadsReplies(postId, [], "failed", String(error.message).slice(0, 500));
    throw error;
  } finally {
    if (session?.browser) await session.browser.close().catch(() => {});
  }
}
if (require.main === module)
  main().catch((error) => {
    console.error(`[THREADS] Pemeriksaan balasan gagal: ${error.message}`);
    process.exitCode = 1;
  });
module.exports = { main };
