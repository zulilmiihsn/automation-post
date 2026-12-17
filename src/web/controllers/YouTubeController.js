// @ts-check
const DataService = require("../services/dataService");
const youtubeService = require("../../services/youtubeService");
const { resolveAssetPath } = require("../../utils/assetFiles");

/**
 * @param {any} res
 * @param {any} error
 * @param {string} fallbackMessage
 */
function handleError(res, error, fallbackMessage) {
  const status =
    Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600
      ? error.statusCode
      : 500;
  return res.status(status).json({
    error: error?.message || fallbackMessage,
    ...(error?.code ? { code: error.code } : {}),
  });
}

/**
 * Escapes text for minimal HTML callback responses.
 * @param {string} value
 */
function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * @param {{ ok: boolean, title: string, message: string, accountId?: string }} payload
 */
function renderOAuthCallbackHtml({ ok, title, message, accountId = "" }) {
  const eventPayload = JSON.stringify({
    type: "larisposting:youtube-oauth",
    ok,
    accountId,
    message,
  });
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #111214; color: #f3f4f6; font-family: system-ui, -apple-system, sans-serif; padding: 24px; }
    .card { max-width: 420px; width: 100%; border: 1px solid #2b2d31; border-radius: 14px; background: #181a1e; padding: 24px; text-align: center; }
    h1 { margin: 0 0 10px; font-size: 1.05rem; }
    p { margin: 0 0 18px; color: #9ca3af; font-size: 0.88rem; line-height: 1.5; }
    button { padding: 9px 16px; border: 1px solid #f3f4f6; border-radius: 8px; background: #f3f4f6; color: #111214; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    <button type="button" onclick="window.close()">Tutup Jendela</button>
  </div>
  <script>
    try {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage(${eventPayload}, window.location.origin);
      }
    } catch (_) {}
    ${ok ? "setTimeout(function(){ window.close(); }, 1200);" : ""}
  </script>
</body>
</html>`;
}

class YouTubeController {
  static async getStatus(_req, res) {
    try {
      return res.json(youtubeService.getStatus());
    } catch (error) {
      return handleError(res, error, "Gagal memuat status YouTube API.");
    }
  }

  static async listAccounts(_req, res) {
    try {
      return res.json(DataService.listYouTubeAccounts());
    } catch (error) {
      return handleError(res, error, "Gagal memuat daftar akun YouTube.");
    }
  }

  static async createAccount(req, res) {
    try {
      const name = String(req.body?.name || "").trim();
      const created = DataService.addYouTubeAccount(name || "Channel YouTube");
      return res.status(201).json(created);
    } catch (error) {
      return handleError(res, error, "Gagal menambah akun YouTube.");
    }
  }

  static async toggleAccount(req, res) {
    try {
      const id = String(req.params?.id || "").trim();
      const existing = DataService.getYouTubeAccount(id);
      if (!existing) return res.status(404).json({ error: "Akun YouTube tidak ditemukan." });
      const nextActive =
        req.body?.isActive !== undefined ? Boolean(req.body.isActive) : !existing.is_active;
      DataService.setYouTubeAccountActive(id, nextActive);
      return res.json(DataService.getYouTubeAccount(id));
    } catch (error) {
      return handleError(res, error, "Gagal mengubah status aktif akun YouTube.");
    }
  }

  static async logoutAccount(req, res) {
    try {
      const id = String(req.params?.id || "").trim();
      const ok = DataService.clearYouTubeAccountAuth(id);
      if (!ok) return res.status(404).json({ error: "Akun YouTube tidak ditemukan." });
      return res.json({ success: true, account: DataService.getYouTubeAccount(id) });
    } catch (error) {
      return handleError(res, error, "Gagal memutuskan koneksi YouTube.");
    }
  }

  static async deleteAccount(req, res) {
    try {
      const id = String(req.params?.id || "").trim();
      const ok = DataService.deleteYouTubeAccount(id);
      if (!ok) return res.status(404).json({ error: "Akun YouTube tidak ditemukan." });
      return res.json({ success: true });
    } catch (error) {
      return handleError(res, error, "Gagal menghapus akun YouTube.");
    }
  }

  static async startOAuth(req, res) {
    try {
      const id = String(req.params?.id || "").trim();
      const account = DataService.getYouTubeAccount(id);
      if (!account) return res.status(404).json({ error: "Akun YouTube tidak ditemukan." });
      const result = youtubeService.buildAuthUrl({ accountId: id });
      return res.json({ accountId: id, ...result });
    } catch (error) {
      return handleError(res, error, "Gagal memulai OAuth Google YouTube.");
    }
  }

  static async oauthCallback(req, res) {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    );
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cache-Control", "no-store");
    const oauthError = String(req.query?.error || "").trim();
    const state = String(req.query?.state || "").trim();
    const code = String(req.query?.code || "").trim();

    if (oauthError) {
      return res
        .status(400)
        .type("html")
        .send(
          renderOAuthCallbackHtml({
            ok: false,
            title: "Login YouTube Dibatalkan",
            message: `Google mengembalikan error: ${oauthError}.`,
          }),
        );
    }

    const accountId = youtubeService.consumeOAuthState(state);
    if (!accountId) {
      return res
        .status(400)
        .type("html")
        .send(
          renderOAuthCallbackHtml({
            ok: false,
            title: "Sesi OAuth Kedaluwarsa",
            message:
              "State OAuth tidak valid atau sudah habis. Klik Hubungkan Google lagi dari tab Akun.",
          }),
        );
    }

    try {
      const tokens = await youtubeService.exchangeCodeForTokens({ code });
      const channel = await youtubeService.fetchOwnChannel({ accessToken: tokens.accessToken });
      DataService.saveYouTubeOAuthTokens(accountId, {
        refreshToken: tokens.refreshToken,
        accessToken: tokens.accessToken,
        tokenExpiresAt: tokens.tokenExpiresAt,
        channelId: channel.channelId,
        channelTitle: channel.channelTitle,
        handle: channel.handle,
        avatarUrl: channel.avatarUrl,
      });

      return res
        .status(200)
        .type("html")
        .send(
          renderOAuthCallbackHtml({
            ok: true,
            accountId,
            title: "YouTube Terhubung",
            message: `Channel ${channel.channelTitle}${channel.handle ? ` (${channel.handle})` : ""} siap dipakai di LarisPosting.`,
          }),
        );
    } catch (error) {
      DataService.markYouTubeAccountError(accountId, error?.message || "OAuth gagal.");
      return res
        .status(502)
        .type("html")
        .send(
          renderOAuthCallbackHtml({
            ok: false,
            accountId,
            title: "Gagal Menghubungkan YouTube",
            message: error?.message || "Gagal menyelesaikan login Google YouTube.",
          }),
        );
    }
  }

  static async listUploads(req, res) {
    try {
      const accountId =
        typeof req.query?.accountId === "string" ? req.query.accountId.trim() : null;
      const limit = req.query?.limit !== undefined ? Number(req.query.limit) : 50;
      return res.json(DataService.listYouTubeUploads({ accountId: accountId || null, limit }));
    } catch (error) {
      return handleError(res, error, "Gagal memuat riwayat upload YouTube.");
    }
  }

  static async uploadDirect(req, res) {
    const body = req.body || {};
    const accountId = String(body.accountId || "").trim();
    if (!accountId) {
      return res.status(400).json({ error: "accountId wajib diisi.", code: "ACCOUNT_ID_MISSING" });
    }
    const videoAsset = String(body.videoPath || "").trim();
    const resolvedVideo = resolveAssetPath(videoAsset, { mustExist: true, videoOnly: true });
    if (!resolvedVideo) {
      return res.status(400).json({
        error: "videoPath wajib file video valid (.mp4, .mov, .webm) di dalam folder assets/.",
        code: "YOUTUBE_VIDEO_INVALID",
      });
    }
    const thumbAsset = String(body.thumbnailPath || "").trim();
    const resolvedThumb = thumbAsset
      ? resolveAssetPath(thumbAsset, { mustExist: true, imageOnly: true })
      : null;

    const title = String(body.title || "").trim();
    const description = String(body.description || "").trim();
    const format =
      String(body.format || "video")
        .trim()
        .toLowerCase() === "shorts"
        ? "shorts"
        : "video";
    const privacyStatus = String(body.privacyStatus || "private")
      .trim()
      .toLowerCase();
    const publishAt = body.publishAt ? String(body.publishAt).trim() : null;

    let uploadRow = null;
    try {
      const accessToken = await youtubeService.ensureFreshAccessToken(accountId);
      uploadRow = DataService.recordYouTubeUpload({
        accountId,
        title,
        description,
        format,
        privacyStatus,
        publishAt,
        videoPath: videoAsset,
        thumbnailPath: thumbAsset || null,
        status: "uploading",
      });

      const uploaded = await youtubeService.uploadVideo({
        accessToken,
        videoFilePath: resolvedVideo,
        title,
        description,
        tags: body.tags || [],
        categoryId: body.categoryId || "22",
        privacyStatus,
        publishAt,
        madeForKids: Boolean(body.madeForKids),
        format,
        thumbnailFilePath: resolvedThumb,
      });

      const saved = DataService.finishYouTubeUpload(uploadRow.id, {
        status: uploaded.publishAt ? "scheduled" : "published",
        videoId: uploaded.videoId,
        videoUrl: uploaded.videoUrl,
        error: uploaded.thumbnailWarning || null,
      });

      return res.status(201).json({
        ok: true,
        upload: saved,
        ...uploaded,
      });
    } catch (error) {
      if (uploadRow?.id) {
        DataService.finishYouTubeUpload(uploadRow.id, {
          status: "failed",
          error: error?.message || "Upload gagal.",
        });
      }
      return handleError(res, error, "Gagal mengupload video ke YouTube.");
    }
  }
}

module.exports = YouTubeController;
