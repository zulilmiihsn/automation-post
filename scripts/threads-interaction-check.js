#!/usr/bin/env node
require("dotenv").config();
const path = require("node:path");
const DataService = require("../src/web/services/dataService");
const store = require("../src/web/services/threadsInteractionStore");
const { openThreadsSession } = require("../src/services/threadsBrowser");
const { checkThreadsInteraction } = require("../src/services/threadsInteractionCheck");

async function main() {
  const id = Number(
    process.argv
      .find((arg) => arg.startsWith("--interaction-id="))
      ?.slice("--interaction-id=".length),
  );
  const attempt = Number(
    process.argv
      .find((arg) => arg.startsWith("--check-attempt="))
      ?.slice("--check-attempt=".length),
  );
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(attempt) || attempt <= 0)
    throw new Error("ID pemeriksaan tidak valid.");
  if (!store.claimInteractionCheck(id, attempt))
    throw new Error("Pemeriksaan sudah diklaim atau status berubah.");
  let session;
  try {
    const row = store.getInteraction(id);
    const account = DataService.getThreadsAccount(row.account_id);
    if (
      !account?.linked ||
      !account.is_active ||
      !row.expected_username ||
      account.username?.toLowerCase() !== row.expected_username.toLowerCase()
    )
      throw new Error("Akun tidak aktif atau berbeda dari identitas saat pengiriman.");
    const root = path.resolve(__dirname, "..");
    const profile = path.resolve(root, account.profile);
    if (!profile.startsWith(path.resolve(root, "profiles") + path.sep))
      throw new Error("Lokasi profil Threads tidak valid.");
    session = await openThreadsSession({
      profileDir: profile,
      accountName: account.name,
      retryLogin: false,
    });
    const result = await checkThreadsInteraction(session.page, row);
    const current = DataService.getThreadsAccount(row.account_id);
    if (
      !current?.linked ||
      !current.is_active ||
      current.username?.toLowerCase() !== row.expected_username.toLowerCase()
    )
      throw new Error("Identitas akun berubah saat pemeriksaan.");
    if (!store.finishInteractionCheck(id, attempt, result))
      throw new Error("Status pemeriksaan sudah berubah; hasil tidak ditimpa.");
    console.log(
      `[THREADS] Pemeriksaan #${id}: ${result.verified ? "terverifikasi" : "tetap belum pasti"}. Tidak mengirim ulang.`,
    );
  } catch (error) {
    store.failInteractionCheck(id, attempt, error.message);
    throw error;
  } finally {
    await session?.browser.close().catch(() => {});
  }
}
if (require.main === module)
  main().catch((error) => {
    console.error(`[THREADS] Pemeriksaan gagal: ${error.message}`);
    process.exitCode = 1;
  });
module.exports = { main };
