const path = require("node:path");
const { execFile } = require("node:child_process");

function runOcr(png) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        path.resolve(__dirname, "../../scripts/threads-ocr.ps1"),
      ],
      { timeout: 15_000, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(png.toString("base64"));
  });
}

async function readImageText(page, image) {
  if (!image) return { status: "not_visible", text: "" };
  if (process.platform !== "win32") return { status: "unavailable", text: "" };
  try {
    const clip = await page.evaluate((postUrl) => {
      const img = [...document.querySelectorAll("img[data-local-ocr-post]")].find(
        (el) => el.getAttribute("data-local-ocr-post") === postUrl,
      );
      if (!img) return null;
      const bounds = img.getBoundingClientRect();
      const left = Math.max(0, bounds.left),
        top = Math.max(0, bounds.top);
      const right = Math.min(innerWidth, bounds.right),
        bottom = Math.min(innerHeight, bounds.bottom);
      if (right - left < 120 || bottom - top < 80) return null;
      return {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
        partial:
          left > bounds.left || top > bounds.top || right < bounds.right || bottom < bounds.bottom,
      };
    }, image.postUrl);
    if (!clip) return { status: "not_visible", text: "" };
    const { x, y, width, height, partial } = clip;
    const png = await page.screenshot({
      clip: { x, y, width, height },
      type: "png",
      timeout: 10_000,
      animations: "disabled",
    });
    const text = (await runOcr(png)).trim().slice(0, 4000);
    return { status: partial ? "partial" : text ? "ok" : "empty", text };
  } catch (error) {
    if (process.env.THREADS_OCR_DEBUG === "1")
      console.warn(`[THREADS OCR] ${error.name}: ${String(error.message || "").split("\n")[0]}`);
    return { status: "failed", text: "" };
  }
}
module.exports = { readImageText };
