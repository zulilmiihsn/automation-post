// @ts-check
const DataService = require("../services/dataService");
const HealthService = require("../../services/healthService");
const RateLimiter = require("../../services/rateLimiter");

class HealthController {
  static async getHealth(_req, res) {
    try {
      const status = HealthService.getStatus();
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static async getActionBudget(req, res) {
    try {
      const { accountId } = req.query;
      if (accountId) {
        res.json(RateLimiter.getBudgetSummary(accountId));
      } else {
        res.json(DataService.getActionBudgetSummary());
      }
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static async getSelectorHealth(_req, res) {
    try {
      res.json(HealthService.getSelectorHealth());
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static getAgentManifest(_req, res) {
    res.json({
      name: "larisposting",
      baseUrl: "http://127.0.0.1:3000",
      docs: {
        agents: "AGENTS.md",
        apiGuide: "docs/API_AGENT_GUIDE.md",
        channelMatrix: "docs/CHANNEL_MATRIX.md",
        roadmap: "docs/ROADMAP_REVAMP.md",
        channels: {
          facebook: "docs/channels/FACEBOOK.md",
          threads: "docs/channels/THREADS.md",
          instagram: "docs/channels/INSTAGRAM.md",
          x: "docs/channels/X.md",
          youtube: "docs/channels/YOUTUBE.md",
          affiliate: "docs/channels/AFFILIATE.md",
        },
      },
      cli: {
        entry: "scripts/agent-cli.js",
        modulesDir: "scripts/cli",
        helpCommand: "node scripts/agent-cli.js help <topic>",
        helpTopics: [
          "facebook",
          "threads",
          "instagram",
          "x",
          "youtube",
          "affiliate",
          "posts",
          "inbox",
        ],
      },
      mcp: {
        entry: "scripts/mcp-server.js",
        transport: "stdio",
        freeLocalOnly: true,
      },
      invariants: {
        noFailOpenFallback: true,
        reserveBeforeSubmit: true,
        zeroRetryAfterSubmit: true,
        noGateBypass: true,
        singleBrowserLock: true,
        lowResourceNoElectron: true,
      },
      channels: {
        facebook: {
          executor: "playwright",
          textOnlyPost: true,
          marketplaceRequiresPhoto: true,
          features: ["marketplace", "viral-share", "sundul", "comment", "scraper", "agent", "chat"],
        },
        threads: {
          executor: "playwright+worker",
          textOnlyPost: true,
          maxChars: 500,
          features: ["publish", "schedule", "worker", "search", "replies", "dm", "dm-followup"],
        },
        instagram: {
          executor: "playwright",
          textOnlyPost: false,
          requiresPhoto: true,
          maxChars: 2200,
          features: ["publish", "schedule", "insights", "dm", "dm-followup"],
        },
        x: {
          executor: "playwright-chrome",
          textOnlyPost: true,
          maxChars: 280,
          features: ["publish", "schedule", "buyer-search", "reply", "dm", "dm-followup"],
        },
        youtube: {
          executor: "youtube-data-api-v3",
          textOnlyPost: false,
          requiresVideo: true,
          maxChars: 5000,
          features: ["video-upload", "shorts-upload", "native-schedule", "oauth2-multi-channel"],
        },
      },
      endpoints: {
        status: ["GET /api/health", "GET /api/automation-status", "GET /api/health/action-budget"],
        listings: ["GET /api/listings", "POST /api/listings", "POST /api/upload"],
        contentBank: [
          "GET /api/account-presets",
          "POST /api/account-presets",
          "GET /api/content-bank?space=growth",
          "POST /api/content-bank",
          "POST /api/content-bank/targets/:targetId/publish",
          "POST /api/content-bank/targets/:targetId/cancel",
        ],
        affiliate: [
          "GET /api/affiliate/items",
          "POST /api/affiliate/items",
          "POST /api/affiliate/draft",
          "GET /api/affiliate/integrations/status",
          "GET /api/affiliate/shopee/search?q=&sort=&limit=",
          "POST /api/affiliate/shopee/shortlink",
          "GET /api/affiliate/tiktok/search?q=&limit=",
          "POST /api/affiliate/marketplace/import",
          "GET /api/content-bank?space=affiliate",
        ],
        facebook: [
          "GET /api/accounts",
          "POST /api/run-automation",
          "POST /api/stop-automation",
          "POST /api/run-sundul",
          "GET /api/chat/threads",
          "POST /api/chat/sync",
          "POST /api/chat/send",
        ],
        threads: [
          "GET /api/threads/accounts",
          "GET /api/threads/preview",
          "POST /api/threads/run",
          "POST /api/threads/schedules",
          "POST /api/threads/searches",
          "GET /api/threads/dm/threads",
          "POST /api/threads/dm/sync",
          "POST /api/threads/dm/send",
          "POST /api/threads/dm/followup",
        ],
        instagram: [
          "GET /api/instagram/accounts",
          "GET /api/instagram/preview",
          "POST /api/instagram/run",
          "POST /api/instagram/schedules",
          "GET /api/instagram/threads",
          "POST /api/instagram/threads/sync",
          "POST /api/instagram/send",
          "POST /api/instagram/followup",
        ],
        x: [
          "GET /api/x/accounts",
          "GET /api/x/preview",
          "POST /api/x/run",
          "POST /api/x/schedules",
          "POST /api/x/search",
          "POST /api/x/replies/draft",
          "POST /api/x/replies",
          "GET /api/x/dm/threads",
          "POST /api/x/dm/sync",
          "POST /api/x/dm/send",
          "POST /api/x/dm/followup",
        ],
        youtube: [
          "GET /api/youtube/status",
          "GET /api/youtube/accounts",
          "POST /api/youtube/accounts",
          "POST /api/youtube/accounts/:id/oauth/start",
          "GET /api/youtube/uploads",
          "POST /api/youtube/upload",
          "POST /api/upload-video",
        ],
      },
    });
  }
}

module.exports = HealthController;
