#!/usr/bin/env node
// Pencatatan manual saja; skrip tidak membuka Facebook atau mengirim pesan.
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");
const DataService = require("../src/web/services/dataService");
const { normalizeThreadUrl } = require("../src/services/chatThread");

async function main() {
  const [accountId, rawUrl] = process.argv.slice(2);
  const threadUrl = normalizeThreadUrl(rawUrl);
  if (!accountId || !threadUrl) {
    throw new Error(
      "Penggunaan: node scripts/resolve-chat-attempt.js <account-id> <url-thread-facebook>",
    );
  }
  const account = (await DataService.getAccounts()).find((item) => item.id === accountId);
  const attempt = DataService.getPendingChatReply(accountId, threadUrl);
  if (!account || !attempt) throw new Error("Akun atau reservasi chat aktif tidak ditemukan.");

  console.log(`Akun: ${account.fbName || account.name} (${accountId})`);
  console.log(`Thread: ${threadUrl}`);
  console.log(`Reservasi UTC: ${attempt.started_at}; status: ${attempt.status}`);
  console.log(`Hash percobaan: ${attempt.incoming_hash}`);
  console.log(
    "Periksa sendiri di Facebook bahwa pesan percobaan ini benar-benar terkirim pada thread dan akun yang tepat.",
  );
  console.log(
    "Skrip tidak menyimpan teks pesan dan tidak dapat memverifikasi hasil. Jangan lanjut jika ragu atau pesan tidak ditemukan.",
  );
  if (!stdin.isTTY || !stdout.isTTY)
    throw new Error("Konfirmasi interaktif diperlukan; tidak ada perubahan.");
  const prompt = readline.createInterface({ input: stdin, output: stdout });
  let answer;
  try {
    answer = await prompt.question(`Ketik TERKIRIM ${accountId} untuk mengonfirmasi: `);
  } finally {
    prompt.close();
  }
  if (answer.trim() !== `TERKIRIM ${accountId}`) {
    console.log("Dibatalkan; reservasi tetap ada.");
    return;
  }
  if (
    !DataService.confirmChatReply(
      accountId,
      threadUrl,
      attempt.incoming_hash,
      attempt.status,
      attempt.started_at,
    )
  ) {
    throw new Error("Reservasi berubah selama pemeriksaan; tidak ada perubahan.");
  }
  console.log("Pemeriksaan manual dicatat. Tidak ada pesan yang dikirim atau dihapus.");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
