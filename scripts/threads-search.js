#!/usr/bin/env node
require("dotenv").config();
const path = require("node:path");
const DataService = require("../src/web/services/dataService");
const { openThreadsSession } = require("../src/services/threadsBrowser");
const { searchVisibleThreads } = require("../src/services/threadsSearch");
const { readThreadsFeed } = require("../src/services/threadsFeed");
const { readThreadsConversation } = require("../src/services/threadsConversation");
const { runThreadsAgent } = require("../src/services/threadsAgent");
const { getThreadsReplyAccountUsername } = require("../src/services/threadsReplies");

async function main() {
  const raw = process.argv
    .find((arg) => arg.startsWith("--search-id="))
    ?.slice("--search-id=".length);
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("ID pencarian tidak valid.");
  if (!DataService.claimThreadsSearch(id))
    throw new Error("Pencarian sudah berjalan atau tidak tersedia.");
  let session;
  try {
    const search = DataService.getThreadsSearch(id);
    if (!search) throw new Error("Pencarian tidak ditemukan.");
    if (search.source === "agent" && search.stop_requested) {
      DataService.completeThreadsAgent(id, "Dihentikan pengguna sebelum pemeriksaan dimulai.");
      return;
    }
    const account = DataService.getThreadsAccount(search.account_id);
    const legacy = search.account_id === "threads" && !account;
    if (!legacy && (!account || !account.linked || !account.is_active))
      throw new Error("Akun Threads tidak aktif atau belum login.");
    const profile = legacy ? "profiles/threads" : account.profile;
    const profileDir = path.isAbsolute(profile) ? profile : path.resolve(__dirname, "..", profile);
    session = await openThreadsSession({
      profileDir,
      accountName: account?.name || "Threads",
      retryLogin: false,
    });
    if (search.source === "agent") {
      const username = await getThreadsReplyAccountUsername(session.page);
      DataService.bindThreadsAgentIdentity(id, username);
      console.log(`[THREADS] Identitas agent terverifikasi: @${username}.`);
      await runThreadsAgent({ page: session.page, searchId: id, store: DataService });
      console.log("[THREADS] Pemeriksaan agent selesai.");
      return;
    }
    const result =
      search.source === "feed"
        ? await readThreadsFeed(session.page, {
            targetType: search.target_type,
            target: search.target,
          })
        : search.source === "conversation"
          ? await readThreadsConversation(session.page, search.target)
          : await searchVisibleThreads(session.page, search.query);
    const targetNote =
      search.target_type === "topic"
        ? "Halaman topik Threads bisa menyertakan hasil terkait yang tidak memakai tag tersebut."
        : search.target_type === "profile"
          ? "Hanya posting yang ditulis oleh profil tersebut, bukan repost akun lain."
          : "";
    const message =
      search.source === "conversation"
        ? `${result.reason} Mencoba membuka ${result.expansions} tombol balasan. Hanya konten yang dimuat dan terbaca; cabang dikelompokkan menurut tampilan, hubungan langsung belum tentu dapat dipastikan.`
        : search.source === "feed"
          ? `${result.reason} ${targetNote} Hasil mungkin belum lengkap. OCR lokal memeriksa gambar pertama yang terdeteksi dan terlihat; teks bisa salah atau terpotong. Video tidak dibaca.`
          : result.empty
            ? "Threads menampilkan tidak ada hasil."
            : "Hanya hasil yang terlihat saat pemeriksaan (maksimal 25); mungkin belum lengkap dan belum tentu relevan.";
    if (!DataService.finishThreadsSearch(id, result.results, message))
      throw new Error("Status pencarian berubah sebelum hasil disimpan.");
    console.log(`[THREADS] Pencarian selesai: ${result.results.length} hasil terbaca. ${message}`);
  } catch (error) {
    DataService.failThreadsSearch(id, error.message);
    throw error;
  } finally {
    if (session?.browser) await session.browser.close().catch(() => {});
  }
}
if (require.main === module)
  main().catch((error) => {
    console.error(`[THREADS] Pencarian gagal: ${error.message}`);
    process.exitCode = 1;
  });
module.exports = { main };
