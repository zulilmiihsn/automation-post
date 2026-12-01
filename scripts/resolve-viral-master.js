#!/usr/bin/env node
// Pencatatan manual saja. Script ini tidak membuka Facebook atau menerbitkan post.
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");
const DataService = require("../src/web/services/dataService");
const { cleanFacebookPostUrl, isFacebookPostUrl } = require("../src/utils/facebookPostUrl");

async function main() {
  const [rawId, rawUrl] = process.argv.slice(2);
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0 || !isFacebookPostUrl(rawUrl)) {
    throw new Error(
      "Penggunaan: node scripts/resolve-viral-master.js <listing-id> <url-post-facebook>",
    );
  }
  const url = cleanFacebookPostUrl(rawUrl);
  const listing = (await DataService.getListings()).find((item) => item.id === id);
  const pending = DataService.getViralMasterPending(id);
  if (!listing || !pending || listing.existingPostUrl) {
    throw new Error(
      "Listing tidak ada, tidak memiliki reservasi pending, atau sudah memiliki URL master.",
    );
  }

  console.log(`Listing: ${listing.title} (ID ${id})`);
  console.log(`Akun percobaan: ${pending.account_id}; waktu reservasi UTC: ${pending.started_at}`);
  if (pending.resolved_url) console.log(`URL hasil sebelumnya: ${pending.resolved_url}`);
  console.log(`URL yang akan disimpan: ${url}`);
  console.log(
    "Periksa sendiri di Facebook: akun pengirim, seluruh deskripsi, foto, dan waktu harus cocok dengan percobaan ini.",
  );
  console.log(
    "Script ini tidak memverifikasi isi atau waktu Facebook. Jangan lanjut jika ada keraguan.",
  );
  if (!stdin.isTTY || !stdout.isTTY)
    throw new Error("Konfirmasi interaktif diperlukan; tidak ada perubahan.");
  const prompt = readline.createInterface({ input: stdin, output: stdout });
  let answer;
  try {
    answer = await prompt.question(`Ketik SIMPAN ${id} untuk mengonfirmasi: `);
  } finally {
    prompt.close();
  }
  if (answer.trim() !== `SIMPAN ${id}`) {
    console.log("Dibatalkan; tidak ada perubahan.");
    return;
  }
  // Commit atomik menolak penimpaan URL yang berubah selama verifikasi.
  if (!DataService.commitViralMaster(id, url, listing.photoUsage || {})) {
    throw new Error("Penyimpanan gagal karena listing atau reservasi berubah; periksa ulang.");
  }
  console.log(
    "URL master tersimpan dan reservasi pending diselesaikan. Tidak ada share yang dilakukan.",
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
