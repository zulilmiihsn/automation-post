// @ts-check

const QUICKTIME_BOXES = new Set(["ftyp", "moov", "mdat", "wide", "free", "skip"]);

const VIDEO_TYPES = [
  {
    mime: "video/mp4",
    extension: ".mp4",
    matches: (buffer) => {
      if (buffer.length < 12) return false;
      const box = buffer.toString("ascii", 4, 8);
      if (box !== "ftyp") return false;
      const brand = buffer.toString("ascii", 8, 12);
      return brand !== "qt  ";
    },
  },
  {
    mime: "video/quicktime",
    extension: ".mov",
    matches: (buffer) => {
      if (buffer.length < 12) return false;
      const box = buffer.toString("ascii", 4, 8);
      if (box === "ftyp") {
        const brand = buffer.toString("ascii", 8, 12);
        return brand === "qt  " || brand.startsWith("qt");
      }
      return QUICKTIME_BOXES.has(box);
    },
  },
  {
    mime: "video/webm",
    extension: ".webm",
    matches: (buffer) =>
      buffer.length >= 4 &&
      buffer[0] === 0x1a &&
      buffer[1] === 0x45 &&
      buffer[2] === 0xdf &&
      buffer[3] === 0xa3,
  },
];

const VIDEO_MIME_EXTENSIONS = Object.freeze(
  Object.fromEntries(VIDEO_TYPES.map(({ mime, extension }) => [mime, extension])),
);

/**
 * @param {Buffer} buffer
 */
function detectVideoType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  return VIDEO_TYPES.find((type) => type.matches(buffer)) || null;
}

/**
 * @param {Buffer} buffer
 * @param {string} [mime]
 */
function isValidVideoBuffer(buffer, mime) {
  const detected = detectVideoType(buffer);
  if (!detected) return false;
  if (!mime) return true;
  // MP4 and QuickTime share ISO BMFF ftyp container in many cameras/exports
  if (
    (mime === "video/mp4" || mime === "video/quicktime") &&
    (detected.mime === "video/mp4" || detected.mime === "video/quicktime")
  ) {
    return true;
  }
  return detected.mime === mime;
}

module.exports = {
  VIDEO_MIME_EXTENSIONS,
  detectVideoType,
  isValidVideoBuffer,
};
