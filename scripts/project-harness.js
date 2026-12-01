#!/usr/bin/env node
require("dotenv").config();
const { cleanupProjectWorktree, runProjectHarness } = require("../src/services/projectHarness");

function usage() {
  console.log(`Usage:
  node scripts/project-harness.js [--engine opencode] [--model <model>] [--cleanup] "<instruction>"

Examples:
  npm run harness:project -- "tambahkan test untuk pagination chat"
  npm run harness:project -- --model opencode/deepseek-v4.1-flash-free "perbaiki bug sync inbox"

Worktree disimpan agar bisa direview. Pakai --cleanup untuk menghapusnya setelah selesai.

Security: worktree bukan sandbox OS. Shell bisa membaca path absolut di luar
worktree. Jalankan hanya untuk agent/project yang tepercaya.`);
}

function parseArgs(argv) {
  let engine = "opencode";
  let model = "";
  let cleanup = false;
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--engine") {
      engine = argv[++i] || "";
    } else if (arg === "--model") {
      model = argv[++i] || "";
    } else if (arg === "--cleanup") {
      cleanup = true;
    } else if (arg === "--help" || arg === "-h") {
      return { help: true };
    } else {
      words.push(arg);
    }
  }
  return { engine, model, cleanup, instruction: words.join(" ").trim() };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }
  if (!args.instruction) {
    usage();
    process.exitCode = 1;
    return;
  }

  console.error(
    "Catatan: worktree bukan sandbox OS; shell bisa membaca path absolut di luar worktree.",
  );
  let result;
  try {
    result = await runProjectHarness({
      engine: args.engine,
      model: args.model,
      instruction: args.instruction,
    });
  } catch (err) {
    console.error(`Gagal: ${err.message}`);
    if (err.project?.worktreePath) {
      console.error(`Worktree disimpan untuk inspeksi: ${err.project.worktreePath}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(result.output || "(tanpa output teks)");
  console.log(`\nWorktree: ${result.worktreePath}`);
  console.log(`Baseline: ${result.baseline}`);
  if (result.status) console.log(`\nStatus:\n${result.status}`);
  if (result.diffStat) console.log(`\nDiff:\n${result.diffStat}`);
  if (result.changedFiles?.length)
    console.log(`\nFile berubah:\n${result.changedFiles.join("\n")}`);

  if (args.cleanup) {
    await cleanupProjectWorktree(result.project);
    console.log("\nWorktree dihapus (--cleanup).");
  }
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exitCode = 1;
});
