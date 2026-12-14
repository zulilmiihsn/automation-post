const path = require("node:path");

const rootDir = path.resolve(__dirname, "../../..");
const dataDir = path.join(rootDir, "data");
const profilesDir = path.join(rootDir, "profiles");
const threadsProfilesDir = path.join(profilesDir, "threads_accounts");
const instagramProfilesDir = path.join(profilesDir, "instagram_accounts");
const xProfilesDir = path.join(profilesDir, "x_accounts");
const accountsFile = path.join(dataDir, "accounts.json");
const listingsFile = path.join(dataDir, "listings.json");
// `profiles/threads` is the legacy single-profile location. Keep both names
// out of the Facebook account sync so Threads profiles never appear as FB accounts.
const reservedProfileDirs = new Set([
  "scraper_bot",
  "threads",
  "threads_accounts",
  "instagram_accounts",
  "x_accounts",
]);

function isReservedProfile(profilePath = "") {
  const normalized = profilePath.replace(/\\/g, "/");
  const dirName = normalized.split("/").filter(Boolean).pop();
  return reservedProfileDirs.has(dirName);
}

module.exports = {
  rootDir,
  dataDir,
  profilesDir,
  threadsProfilesDir,
  instagramProfilesDir,
  xProfilesDir,
  accountsFile,
  listingsFile,
  reservedProfileDirs,
  isReservedProfile,
};
