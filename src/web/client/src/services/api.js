import { accountsApi } from "./api/accounts";
import { automationApi } from "./api/automation";
import { chatApi } from "./api/chat";
import { contentBankApi } from "./api/contentBank";
import { groupsApi } from "./api/groups";
import { instagramApi } from "./api/instagram";
import { listingsApi } from "./api/listings";
import { systemApi } from "./api/system";
import { threadsApi } from "./api/threads";
import { xApi } from "./api/x";
import { youtubeApi } from "./api/youtube";

export {
  accountsApi,
  automationApi,
  chatApi,
  contentBankApi,
  groupsApi,
  instagramApi,
  listingsApi,
  systemApi,
  threadsApi,
  xApi,
  youtubeApi,
};

export const api = {
  ...systemApi,
  ...accountsApi,
  ...listingsApi,
  ...automationApi,
  ...groupsApi,
  ...chatApi,
  ...contentBankApi,
  ...threadsApi,
  ...instagramApi,
  ...xApi,
  ...youtubeApi,
};
