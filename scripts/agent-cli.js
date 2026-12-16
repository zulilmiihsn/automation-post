#!/usr/bin/env node
/**
 * LarisPosting — Terminal AI Agent CLI Toolkit
 *
 * Clean, zero-dependency command-line interface over the local HTTP API
 * (http://127.0.0.1:3000/api/*) for terminal AI agents (Claude Code, Codex,
 * OpenCode, Antigravity, Gemini CLI) and human power users.
 *
 * Enforces all project safety invariants:
 * - Strictly localhost only
 * - Checks GET /api/automation-status before browser actions (fail-closed)
 * - Routes all mutations/sends through Express controllers (atomic SQLite locks)
 */

const {
  apiRequest,
  getWitaDateKey,
  parseArgs,
  parseSqlTimestampMs,
  printJson,
  uploadImage,
} = require("./cli/core");
const {
  handleAccounts,
  handleBudget,
  handleLogs,
  handlePosts,
  handlePresets,
  handleProducts,
  handleReports,
  handleStatus,
} = require("./cli/system");
const {
  handleFollowupDm,
  handleInbox,
  handleMessages,
  handleSendDm,
  handleSyncInbox,
} = require("./cli/inbox");
const { handleFb, handleIg, handleThreads, handleX } = require("./cli/channels");
const { handleYouTube } = require("./cli/youtube");
const {
  extractXSearchResults,
  handleAffiliate,
  isSafeExternalHttpsUrl,
  researchAffiliateUrl,
  scoreAffiliateCandidate,
  scoreAffiliateForToday,
} = require("./cli/affiliate");
const { printHelp } = require("./cli/help");

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [cmd, sub, ...rest] = positional;

  if (!cmd || cmd === "help" || flags.help) {
    printHelp(cmd === "help" ? sub : cmd);
    return;
  }

  let result;
  if (cmd === "status") result = await handleStatus();
  else if (cmd === "manifest") result = await apiRequest("GET", "/api/agent-manifest");
  else if (cmd === "budget") result = await handleBudget(flags);
  else if (cmd === "logs") result = await handleLogs(flags);
  else if (cmd === "reports") result = await handleReports(sub, rest);
  else if (cmd === "stores") result = await apiRequest("GET", "/api/groups");
  else if (cmd === "accounts") result = await handleAccounts(sub, rest, flags);
  else if (cmd === "upload") {
    if (!sub) throw new Error("Isi path gambar: upload <filePath>");
    result = await uploadImage(sub);
  } else if (cmd === "products") result = await handleProducts(sub, rest, flags);
  else if (cmd === "posts") result = await handlePosts(sub, rest, flags);
  else if (cmd === "presets") result = await handlePresets(sub, rest, flags);
  else if (cmd === "affiliate") result = await handleAffiliate(sub, rest, flags);
  else if (cmd === "inbox") result = await handleInbox(sub, flags);
  else if (cmd === "messages") result = await handleMessages(sub, rest[0]);
  else if (cmd === "sync-inbox") result = await handleSyncInbox(sub, flags);
  else if (cmd === "send-dm") result = await handleSendDm(sub, flags);
  else if (cmd === "followup-dm") result = await handleFollowupDm(sub, flags);
  else if (cmd === "threads") result = await handleThreads(sub, rest, flags);
  else if (cmd === "x") result = await handleX(sub, rest, flags);
  else if (cmd === "ig") result = await handleIg(sub, rest, flags);
  else if (cmd === "fb") result = await handleFb(sub, rest, flags);
  else if (cmd === "youtube" || cmd === "yt") result = await handleYouTube(sub, rest, flags);
  else {
    throw new Error(`Perintah tidak dikenal: ${cmd}. Jalankan "node scripts/agent-cli.js help".`);
  }

  printJson(result);
}

if (require.main === module) {
  main().catch((error) => {
    const output = {
      ok: false,
      error: error?.message || String(error),
      ...(error?.status ? { status: error.status } : {}),
      ...(error?.payload ? { detail: error.payload } : {}),
    };
    process.stderr.write(`${JSON.stringify(output, null, 2)}\n`);
    process.exit(error?.exitCode || 1);
  });
}

module.exports = {
  extractXSearchResults,
  getWitaDateKey,
  isSafeExternalHttpsUrl,
  parseArgs,
  parseSqlTimestampMs,
  researchAffiliateUrl,
  scoreAffiliateCandidate,
  scoreAffiliateForToday,
};
