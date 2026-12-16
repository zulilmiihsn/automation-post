// Turns raw backend/Playwright login failures into one friendly Indonesian
// message for toasts, and a shorter variant for account-card error text.
// Messages that are already human-readable (backend Indonesian errors)
// pass through unchanged.

function rawMessage(raw) {
  if (!raw) return "";
  if (typeof raw === "string") return raw.trim();
  return String(raw.message || raw.error || "").trim();
}

function classify(msg) {
  if (
    /target (page|context),? (or )?browser has been closed|browser has been closed|page.*closed/i.test(
      msg,
    )
  ) {
    return "closed";
  }
  if (/timeout|timed out/i.test(msg)) return "timeout";
  if (/net::|err_internet|err_connection|err_name_not_resolved|navigation.*failed/i.test(msg)) {
    return "network";
  }
  if (/locator\.|waiting for|page\.waitFor|page\.goto|strict mode violation/i.test(msg)) {
    return "page";
  }
  return "other";
}

export function formatLoginError(raw, channel = "akun") {
  const msg = rawMessage(raw);
  if (!msg) return `Login ${channel} gagal. Coba lagi.`;
  switch (classify(msg)) {
    case "closed":
      return `Browser login ${channel} ditutup sebelum sesi selesai. Coba login lagi.`;
    case "timeout":
      return `Waktu menunggu login ${channel} habis. Coba lagi dan selesaikan login di jendela browser.`;
    case "network":
      return `Koneksi ke ${channel} bermasalah saat login. Periksa internet, lalu coba lagi.`;
    case "page":
      return `Halaman login ${channel} tidak termuat sempurna. Coba login lagi.`;
    default:
      return msg;
  }
}

export function formatStoredLoginError(raw) {
  const msg = rawMessage(raw);
  if (!msg) return "";
  switch (classify(msg)) {
    case "closed":
      return "Browser ditutup sebelum login selesai";
    case "timeout":
      return "Login timeout — coba lagi";
    case "network":
      return "Koneksi bermasalah saat login";
    case "page":
      return "Halaman login tidak termuat — coba lagi";
    default:
      return msg.length > 120 ? `${msg.slice(0, 117)}…` : msg;
  }
}
