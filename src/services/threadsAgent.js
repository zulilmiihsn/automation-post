const { performThreadsInteraction } = require("./threadsInteraction");
const {
  decideThreadsAgent,
  validateDecision,
  MAX_AGENT_STEPS,
  MAX_AGENT_POSTS,
} = require("./threadsAgentPlanner");
const { readThreadsFeed } = require("./threadsFeed");
const { readThreadsConversation } = require("./threadsConversation");
const { inspectPostImage } = require("./threadsAgentImage");

// Persist each decision before browser execution; writes also reserve their own submit.
async function runThreadsAgent({
  page,
  searchId,
  store,
  decide = decideThreadsAgent,
  interact = performThreadsInteraction,
}) {
  const expectedUsername = store.getThreadsSearch(searchId)?.account_username;
  for (let number = 1; number <= MAX_AGENT_STEPS + 1; number++) {
    const run = store.getThreadsSearch(searchId);
    if (!run || run.source !== "agent" || run.status !== "running")
      throw new Error("Agent tidak lagi berjalan.");
    if (
      run.allow_interactions === 1 &&
      (!expectedUsername || run.account_username !== expectedUsername)
    )
      throw new Error("Identitas akun agent belum terikat atau berubah.");
    if (run.stop_requested) {
      store.completeThreadsAgent(
        searchId,
        "Dihentikan pengguna. Hasil yang tersimpan mungkin belum lengkap.",
      );
      return;
    }
    const mustFinish = number > MAX_AGENT_STEPS || run.results.length >= MAX_AGENT_POSTS;
    const context = {
      goal: run.target,
      observations: run.results,
      steps: run.steps,
      mustFinish,
      engine: run.engine,
      allowInteractions: run.allow_interactions === 1,
    };
    const decision = validateDecision(await decide(context), context);
    if (mustFinish && decision.action !== "finish")
      throw new Error("Batas riset tercapai, tetapi AI tidak mengakhiri pemeriksaan.");
    store.saveThreadsAgentFindings(searchId, decision.findings);
    if (
      !store.startThreadsAgentStep(
        searchId,
        number,
        decision.action,
        decision.target,
        decision.reason,
      )
    ) {
      const current = store.getThreadsSearch(searchId);
      if (current?.stop_requested) {
        store.completeThreadsAgent(
          searchId,
          "Dihentikan pengguna. Hasil yang tersimpan mungkin belum lengkap.",
        );
        return;
      }
      throw new Error("Agent tidak lagi berjalan.");
    }
    try {
      if (decision.action === "finish") {
        store.finishThreadsAgentStep(searchId, number, [], "AI mengakhiri pemeriksaan.", null);
        store.completeThreadsAgent(
          searchId,
          `Ringkasan AI: ${decision.summary} ${mustFinish ? "Batas riset tercapai. " : ""}Hanya konten yang dimuat dan terbaca; hasil tidak dijamin lengkap.`,
        );
        return;
      }
      if (["like", "reply", "repost"].includes(decision.action)) {
        const canAct = () => {
          const current = store.getThreadsSearch(searchId);
          const account = store.getThreadsAccount(run.account_id);
          return (
            current?.status === "running" &&
            !current.stop_requested &&
            current.allow_interactions === 1 &&
            current.account_username === expectedUsername &&
            account?.linked &&
            account.is_active &&
            account.username?.toLowerCase() === expectedUsername.toLowerCase()
          );
        };
        const result = await interact({
          page,
          accountId: run.account_id,
          expectedUsername,
          action: decision.action,
          target: decision.target,
          text: decision.text,
          canAct,
        });
        store.finishThreadsAgentStep(
          searchId,
          number,
          [],
          `Interaksi #${result.id} (${result.status}): ${result.message}${decision.action === "reply" ? ` Balasan: ${decision.text}` : ""}`,
          decision.target,
          result.id,
        );
        if (result.status !== "verified") {
          store.completeThreadsAgent(
            searchId,
            `Interaksi #${result.id} belum terverifikasi. Agent berhenti; periksa manual sebelum aktivitas lanjutan.`,
          );
          return;
        }
        continue;
      }
      let items = [];
      let reason = "";
      let origin = null;
      if (["home", "topic", "search", "profile"].includes(decision.action)) {
        const result = await readThreadsFeed(page, {
          targetType: decision.action,
          target: decision.target,
          ocrEnabled: decision.ocr,
        });
        items = result.results;
        reason = `${result.reason} OCR lokal ${decision.ocr ? "diaktifkan" : "tidak digunakan"} untuk langkah ini.`;
      } else if (decision.action === "conversation") {
        const result = await readThreadsConversation(page, decision.target);
        items = result.results;
        origin = decision.target;
        reason = `${result.reason} Mencoba membuka ${result.expansions} tombol balasan. Hubungan langsung antarbalasan belum tentu dapat dipastikan.`;
      } else if (decision.action === "image") {
        const row = run.results.find((item) => item.post_url === decision.target);
        const ocr = await inspectPostImage(page, decision.target);
        items = [
          {
            url: row.post_url,
            author: row.author,
            body: row.body,
            publishedAt: row.published_at,
            kind: row.kind,
            branchKey: row.branch_key,
            hasImage: true,
            ocr,
          },
        ];
        reason = `OCR lokal: ${ocr.status}. OCR bisa keliru dan tidak memahami isi foto.`;
      } else throw new Error("Aksi agent tidak diizinkan.");
      const known = new Set(run.results.map((row) => row.post_url));
      let remaining = MAX_AGENT_POSTS - known.size;
      const retained = items.filter((item) => {
        if (known.has(item.url)) return true;
        if (remaining <= 0) return false;
        known.add(item.url);
        remaining--;
        return true;
      });
      if (retained.length < items.length)
        reason +=
          " Batas 100 posting tersimpan tercapai; sebagian hasil langkah ini tidak disimpan.";
      store.finishThreadsAgentStep(searchId, number, retained, reason, origin);
      if (store.getThreadsSearch(searchId)?.stop_requested) {
        store.completeThreadsAgent(
          searchId,
          "Dihentikan pengguna. Hasil yang tersimpan mungkin belum lengkap.",
        );
        return;
      }
      // The next iteration still asks AI to assess the last batch, but cannot navigate further.
    } catch (error) {
      store.failThreadsAgentStep(searchId, number, error.message);
      throw error;
    }
  }
  throw new Error("Batas riset tercapai sebelum ringkasan AI selesai.");
}
module.exports = { runThreadsAgent };
