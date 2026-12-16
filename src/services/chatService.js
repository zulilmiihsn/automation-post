const Logger = require("../utils/logger");
const InteractionEngine = require("../core/interactionEngine");
const AIChatService = require("./aiChatService");
const DataService = require("../web/services/dataService");
const { createHash } = require("node:crypto");
const {
  readChatBubbles,
  normalizeThreadUrl,
  openThreadByBuyer,
  collectThreadRows,
  resolveInboxThreadUrl,
  sendTextToThread,
  assertChatText,
  assertChatPageReady,
  isChatBlocked,
} = require("./chatThread");

class ChatService {
  constructor(page, accountName = "CHAT") {
    this.page = page;
    this.engine = new InteractionEngine(page, accountName);
    this.logger = new Logger(accountName);
  }

  /**
   * Automate replying to up to 15 last chat messages in the Marketplace inbox.
   * @param {{ replyText?: string, useAI?: boolean, threadUrl?: string, pin?: string, accountId?: string, fbName?: string }} [options] - Options including customized reply templates
   */
  async replyToInbox(options = {}) {
    const { replyText, fbName } = options;
    const useAI = options.useAI !== false; // Default enabled
    this.logger.info(`Membuka Inbox Marketplace... (AI mode: ${useAI})`);

    try {
      if (!useAI) assertChatText(replyText);
      const targetThread =
        options.threadUrl === undefined ? null : normalizeThreadUrl(options.threadUrl);
      if (options.threadUrl !== undefined && !targetThread)
        throw new Error("URL batas pengujian chat tidak valid; inbox tidak diproses");
      const currentUrl = this.page.url();
      if (!currentUrl.includes("/marketplace/inbox")) {
        await this.page.goto("https://www.facebook.com/marketplace/inbox", {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
      } else {
        this.logger.info("Sudah di halaman Inbox. Merefresh halaman...");
        await this.page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
      }

      await assertChatPageReady(this.page);
      const finalUrl = this.page.url();
      this.logger.info(`URL halaman saat ini: ${finalUrl}`);
      if (finalUrl.includes("login.php") || finalUrl.includes("/login")) {
        this.logger.error("Akun belum login atau sesi habis (dialihkan ke halaman login)!");
        return { success: false, error: "Session expired / Not logged in" };
      }

      const maxChats = 15;
      let processedCount = 0;
      const threadResults = [];
      await this.page.waitForFunction(
        () => {
          const root = document.querySelector('[role="main"]');
          if (!root) return false;
          return /** @type {HTMLElement[]} */ ([
            ...root.querySelectorAll('div[role="button"], a[role="link"]'),
          ]).some((el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && /·/.test(el.innerText || "");
          });
        },
        null,
        { timeout: 30000 },
      );
      const rows = await collectThreadRows(this.page, maxChats);
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const threadText = row.rowText || row.line;
        const firstLine = row.buyer || threadText.split("\n")[0] || `Chat #${i + 1}`;

        // Lewati jika tombol utility atau link "Lihat semua"
        if (
          firstLine.toLowerCase().includes("lihat semua") ||
          firstLine.toLowerCase().includes("see all") ||
          threadText.toLowerCase().includes("lihat semua")
        ) {
          this.logger.info(`Lewati link utilitas: "${firstLine.trim()}"`);
          continue;
        }

        this.logger.info(`[${i + 1}/${maxChats}] Memeriksa chat dari: "${firstLine.trim()}"`);

        const lowerText = threadText.toLowerCase();
        const keywords = [
          "masih ada",
          "ready",
          "masih?",
          "ada?",
          "apakah ini masih ada",
          "barang ini masih ada",
        ];
        const previewSignals = [
          ...keywords,
          "belum dibaca",
          "unread",
          "menunggu tanggapan",
          "waiting for your response",
          "mengirimi anda pesan",
          "sent you a message",
        ];
        const matchesPreview = useAI
          ? previewSignals.some((kw) => lowerText.includes(kw))
          : keywords.some((kw) => lowerText.includes(kw));

        // Sidebar previews are discovery hints, never proof of message direction.
        // A scoped check must inspect the target's actual history even if the
        // preview does not contain an availability keyword.
        if (!matchesPreview && !targetThread) {
          this.logger.info(`Lewati chat "${firstLine.trim()}": Tidak cocok kata kunci.`);
          threadResults.push({
            buyer: firstLine.trim(),
            status: "skipped",
            reason: "tak-cocok-keyword",
          });
          continue;
        }

        let scopedTargetOpened = false;
        try {
          this.logger.success(`Menemukan chat cocok di daftar inbox: "${threadText.trim()}"`);

          await this.page.goto("https://www.facebook.com/marketplace/inbox", {
            waitUntil: "domcontentloaded",
            timeout: 30000,
          });
          await this.page.waitForFunction(
            (text) =>
              /** @type {HTMLElement[]} */ ([
                ...document.querySelectorAll('div[role="button"], a[role="link"]'),
              ]).some((element) => {
                const rect = element.getBoundingClientRect();
                return (
                  rect.width > 0 && rect.height > 0 && (element.innerText || "").trim() === text
                );
              }),
            row.rowText,
            { timeout: 30000 },
          );
          const threadUrl = await resolveInboxThreadUrl(this.page, row);
          if (targetThread && threadUrl !== targetThread) {
            threadResults.push({
              buyer: firstLine.trim(),
              status: "skipped",
              reason: "di-luar-thread-yang-dibatasi",
            });
            continue;
          }
          scopedTargetOpened = Boolean(targetThread);
          if (!(await openThreadByBuyer(this.page, this.engine, { href: threadUrl }, 30000)))
            throw new Error("Thread Messenger tidak dapat diverifikasi");
          if (normalizeThreadUrl(this.page.url()) !== threadUrl) {
            throw new Error("URL thread yang dibuka tidak cocok");
          }

          // Unlock E2EE if pin is supplied
          if (options.pin) {
            await this.handleE2eeUnlock(options.pin);
          }

          // Muat riwayat penuh: scroll pane ke atas hingga mentok (max 8x) agar AI punya konteks
          await this._loadFullHistory();
          await assertChatPageReady(this.page);

          // Determine if the last message requires a reply from DOM history (for non-E2EE)
          const rawBubbles = await readChatBubbles(
            this.page,
            {
              buyerFirst: row.buyer,
            },
            threadUrl,
          );
          const messages = (rawBubbles || [])
            .filter((m) => !m.sys)
            .map((m) => ({
              text: m.text,
              messageId: m.messageId || null,
              isOutgoing: m.out,
              directionVerified: m.directionVerified && !m.duplicateText,
            }));
          let decision;
          if (messages.length === 0) {
            decision = {
              shouldReply: false,
              reason: "Riwayat pesan tidak terbaca; balasan dibatalkan agar tidak menebak.",
              messages: [],
            };
          } else if (messages.some((m) => m.isOutgoing === null)) {
            decision = {
              shouldReply: false,
              reason: "Ada pesan yang pengirimnya tidak dapat dipastikan; balasan diblokir.",
              messages,
            };
          } else {
            const lastMsg = messages[messages.length - 1];
            if (!lastMsg.directionVerified || !lastMsg.messageId) {
              decision = {
                shouldReply: false,
                reason: "Pengirim atau ID pesan terakhir tidak dapat dipastikan.",
                messages,
              };
            } else if (lastMsg.isOutgoing) {
              decision = {
                shouldReply: false,
                reason: "Pesan terakhir dikirim oleh kita (sudah dibalas).",
                messages,
              };
            } else {
              const lastText = lastMsg.text.toLowerCase();
              const kws = [
                "masih ada",
                "ready",
                "masih?",
                "ada?",
                "apakah ini masih ada",
                "barang ini masih ada",
              ];
              const matches = useAI
                ? Boolean(lastText.trim())
                : kws.some((kw) => lastText.includes(kw));
              decision = matches
                ? {
                    shouldReply: true,
                    clientMessage: lastMsg.text,
                    messageId: lastMsg.messageId,
                    messages,
                  }
                : {
                    shouldReply: false,
                    reason: `Pesan terakhir tidak cocok kata kunci: "${lastMsg.text}"`,
                    messages,
                  };
            }
          }

          if (decision.messages && decision.messages.length > 0) {
            const lastFew = decision.messages.slice(-3);
            this.logger.info(
              `Riwayat chat terakhir: ${lastFew.map((m) => `[${!m.directionVerified ? "TIDAK PASTI" : m.isOutgoing ? "KITA" : "PEMBELI"}] "${m.text}"`).join(" -> ")}`,
            );
          }

          if (decision.shouldReply) {
            // Generate AI reply or use template
            let finalReply = replyText;
            if (useAI) {
              const aiReply = await AIChatService.generateReply(
                decision.clientMessage,
                { title: row.topic || "" },
                decision.messages || [],
                { username: firstLine.trim().slice(0, 80) },
              );
              if (aiReply) {
                finalReply = aiReply;
                this.logger.info(`AI Reply: "${aiReply}"`);
              } else {
                this.logger.warn(
                  "AI tidak menghasilkan balasan; chat dilewati tanpa template cadangan.",
                );
                threadResults.push({
                  buyer: firstLine.trim(),
                  status: "skipped",
                  reason: "ai-tidak-menghasilkan-balasan",
                });
                if (scopedTargetOpened) break;
                continue;
              }
            }

            this.logger.success(`Pesan masuk cocok: "${decision.clientMessage}". Membalas...`);

            const incomingHash = createHash("sha256").update(decision.clientMessage).digest("hex");
            const sendOutcome = await sendTextToThread(this.page, this.engine, finalReply, {
              threadUrl,
              buyerFirst: row.buyer,
              beforeEnter: async () => {
                const history = await this._readHistory(row.buyer, threadUrl);
                if (!history.length || history.some((m) => m.isOutgoing === null))
                  throw new Error("Ada pesan yang pengirimnya tidak dapat dipastikan");
                const latest = history[history.length - 1];
                if (
                  !latest ||
                  latest.isOutgoing !== false ||
                  latest.text !== decision.clientMessage ||
                  (decision.messageId && latest.messageId !== decision.messageId)
                )
                  throw new Error("Pesan terakhir berubah atau pengirim tidak dapat dipastikan");
              },
              beforeSubmit: () =>
                options.accountId &&
                DataService.reserveChatReply(options.accountId, threadUrl, incomingHash),
              onSubmitted: (verified) =>
                DataService.updateChatReplyAttempt(
                  options.accountId,
                  threadUrl,
                  incomingHash,
                  verified ? "confirmed" : "unverified",
                ),
            });
            const deliveryVerified = Boolean(sendOutcome?.deliveryVerified);
            if (deliveryVerified) processedCount++;
            threadResults.push({
              buyer: row.buyer,
              status: deliveryVerified ? "submitted" : "unverified",
              deliveryVerified,
              messageId: sendOutcome?.messageId || null,
              reply: finalReply.slice(0, 200),
            });
            if (!deliveryVerified) {
              this.logger.warn(
                `Submit chat untuk "${row.buyer}" belum terverifikasi delivery; batch dihentikan.`,
              );
              return {
                success: false,
                uncertain: true,
                replied: processedCount,
                threads: threadResults,
              };
            }
          } else {
            this.logger.info(`Lewati chat: ${decision.reason}`);
            threadResults.push({
              buyer: firstLine.trim(),
              status: "skipped",
              reason: decision.reason,
            });
          }
        } catch (err) {
          if (
            isChatBlocked(err) ||
            ["CHAT_SUBMIT_UNCERTAIN", "CHAT_ATTEMPT_BLOCKED"].includes(err.code)
          ) {
            threadResults.push({
              buyer: row.buyer,
              status: "unverified",
              reason: err.message.slice(0, 120),
            });
            return {
              success: false,
              uncertain: true,
              blocked: isChatBlocked(err),
              replied: processedCount,
              threads: threadResults,
            };
          }
          this.logger.error(`Gagal memproses chat ke-${i + 1}: ${err.message}`);
          threadResults.push({
            buyer: firstLine.trim(),
            status: "failed",
            reason: err.message.slice(0, 120),
          });
        }
        if (scopedTargetOpened) break;
      }

      this.logger.info(`Selesai memproses inbox. Total submit diamati: ${processedCount} chat.`);
      return { success: true, replied: processedCount, threads: threadResults };
    } catch (err) {
      this.logger.error("Kesalahan fatal saat membalas inbox", err);
      return { success: false, blocked: isChatBlocked(err), error: err.message };
    }
  }

  async _openThreadByBuyer(thread, timeout = 30000) {
    return openThreadByBuyer(this.page, this.engine, thread, timeout);
  }

  /**
   * Follow-up thread sunyi: kita terakhir bicara + sunyi N hari.
   * @returns {Promise<Array>} hasil per thread
   */
  async followUpThreads(account, candidates, options = {}) {
    const { pin, useAI = true, replyText } = options;
    if (!useAI) assertChatText(replyText);
    const out = [];
    for (const thread of candidates) {
      try {
        const opened = await this._openThreadByBuyer(thread);
        if (!opened) {
          out.push({
            key: thread.key,
            buyer: thread.buyer,
            status: "failed",
            reason: "thread-tak-terbuka",
          });
          continue;
        }
        await this.handleE2eeUnlock(pin);
        await this._loadFullHistory(4);
        const threadUrl = normalizeThreadUrl(thread.href);
        const history = await this._readHistory(thread.buyer, threadUrl);
        if (
          !history.length ||
          history.some((m) => m.isOutgoing === null) ||
          history[history.length - 1].isOutgoing !== true ||
          !history[history.length - 1].messageId
        ) {
          out.push({
            key: thread.key,
            buyer: thread.buyer,
            status: "skipped",
            reason: "pesan-terakhir-tidak-terverifikasi-sebagai-pesan-kita",
          });
          continue;
        }
        const lastBuyer = [...history].reverse().find((m) => m.isOutgoing === false);
        let finalReply = replyText;
        if (useAI) {
          if (
            !lastBuyer?.messageId ||
            history.slice(history.lastIndexOf(lastBuyer) + 1).some((m) => m.isOutgoing !== true)
          ) {
            out.push({
              key: thread.key,
              buyer: thread.buyer,
              status: "skipped",
              reason: "pesan-pembeli-tidak-terverifikasi",
            });
            continue;
          }
          const aiReply = await AIChatService.generateReply(
            lastBuyer.text,
            { title: thread.topic },
            history,
            { username: `${thread.buyer}`, followup: true },
          );
          if (!aiReply) {
            out.push({
              key: thread.key,
              buyer: thread.buyer,
              status: "skipped",
              reason: "ai-tidak-menghasilkan-balasan",
            });
            continue;
          }
          finalReply = aiReply;
        }
        const previous = history[history.length - 1];
        const hash = createHash("sha256").update(`followup\0${previous.text}`).digest("hex");
        const sendOutcome = await sendTextToThread(this.page, this.engine, finalReply, {
          threadUrl,
          buyerFirst: thread.buyer,
          beforeEnter: async () => {
            const current = await this._readHistory(thread.buyer, threadUrl);
            if (!current.length || current.some((m) => m.isOutgoing === null))
              throw new Error("Ada pesan yang pengirimnya tidak dapat dipastikan");
            const latest = current[current.length - 1];
            if (
              !latest ||
              latest.isOutgoing !== true ||
              latest.text !== previous.text ||
              (previous.messageId && latest.messageId !== previous.messageId)
            )
              throw new Error("Pesan terakhir berubah atau pengirim tidak dapat dipastikan");
          },
          beforeSubmit: () =>
            account.id && DataService.reserveChatReply(account.id, threadUrl, hash),
          onSubmitted: (verified) =>
            DataService.updateChatReplyAttempt(
              account.id,
              threadUrl,
              hash,
              verified ? "confirmed" : "unverified",
            ),
        });
        const deliveryVerified = Boolean(sendOutcome?.deliveryVerified);
        out.push({
          key: thread.key,
          buyer: thread.buyer,
          status: deliveryVerified ? "submitted" : "unverified",
          deliveryVerified,
          messageId: sendOutcome?.messageId || null,
          reply: finalReply.slice(0, 200),
        });
        if (!deliveryVerified) {
          this.logger.warn(
            `Submit follow-up untuk "${thread.buyer}" belum terverifikasi delivery; batch dihentikan.`,
          );
          return out;
        }
      } catch (e) {
        const stop =
          isChatBlocked(e) || ["CHAT_SUBMIT_UNCERTAIN", "CHAT_ATTEMPT_BLOCKED"].includes(e.code);
        out.push({
          key: thread.key,
          buyer: thread.buyer,
          status: stop ? "unverified" : "failed",
          reason: (e.message || "").slice(0, 120),
        });
        if (stop) return out;
      }
    }
    return out;
  }

  async _readHistory(buyerFirst, threadUrl) {
    const raw = await readChatBubbles(
      this.page,
      {
        buyerFirst: String(buyerFirst || ""),
      },
      threadUrl,
    );
    return raw
      .filter((message) => !message.sys)
      .map((message) => ({
        text: message.text,
        messageId: message.messageId || null,
        isOutgoing: message.directionVerified && !message.duplicateText ? message.out : null,
      }));
  }

  async _loadFullHistory(maxScrolls = 8) {
    const sel = [
      'div[role="presentation"]',
      '[aria-label^="Pukul" i]',
      '[data-testid="message-text"]',
    ].join(", ");
    let lastCount = -1;
    for (let i = 0; i < maxScrolls; i++) {
      const count = await this.page
        .evaluate((s) => document.querySelectorAll(s).length, sel)
        .catch(() => 0);
      if (count === lastCount) break;
      lastCount = count;
      await this.page
        .evaluate(() => {
          const main = document.querySelector('[role="main"]');
          const scroller = (el) => {
            let p = el;
            while (p && p !== document.body) {
              const st = getComputedStyle(p);
              if (/auto|scroll/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 50)
                return p;
              p = p.parentElement;
            }
            return null;
          };
          const pane = scroller(main);
          if (pane) pane.scrollTop = 0; // tarik ke atas = muat pesan lama
        })
        .catch(() => {});
      await this.page
        .waitForFunction(
          ({ selector, previous }) => document.querySelectorAll(selector).length > previous,
          { selector: sel, previous: count },
          { timeout: 2000 },
        )
        .catch(() => {});
    }
  }

  // Compatibility entry point: never enter stored secrets or guess a recovery flow.
  async handleE2eeUnlock(_pin = undefined) {
    await assertChatPageReady(this.page);
  }
}

module.exports = ChatService;
