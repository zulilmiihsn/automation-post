const ListingDataService = require("./listingDataService");
const AccountDataService = require("./accountDataService");
const AgentDataService = require("./agentDataService");
const ChatStore = require("./chatStore");
const NotificationDataService = require("./notificationDataService");
const OperationDataService = require("./operationDataService");
const ReportDataService = require("./reportDataService");
const RuntimeDataService = require("./runtimeDataService");
const ThreadsStore = require("./threadsStore");
const ThreadsDmStore = require("./threadsDmStore");
const ThreadsSearchStore = require("./threadsSearchStore");
const ThreadsAgentStore = require("./threadsAgentStore");
const ThreadsScheduleStore = require("./threadsScheduleStore");
const InstagramStore = require("./instagramStore");
const InstagramScheduleStore = require("./instagramScheduleStore");
const XStore = require("./xStore");
const XScheduleStore = require("./xScheduleStore");
const XDmStore = require("./xDmStore");
const WorkspaceDataService = require("./workspaceDataService");
const ContentBankStore = require("./contentBankStore");
const YouTubeStore = require("./youtubeStore");

/**
 * Compatibility facade while callers migrate to domain repositories.
 *
 * @typedef {typeof ListingDataService &
 *   typeof AccountDataService &
 *   typeof AgentDataService &
 *   typeof ChatStore &
 *   typeof NotificationDataService &
 *   typeof OperationDataService &
 *   typeof ReportDataService &
 *   typeof RuntimeDataService &
 *   typeof ThreadsStore &
 *   typeof ThreadsDmStore &
 *   typeof ThreadsSearchStore &
 *   typeof ThreadsAgentStore &
 *   typeof ThreadsScheduleStore &
 *   typeof InstagramStore &
 *   typeof InstagramScheduleStore &
 *   typeof XStore &
 *   typeof XScheduleStore &
 *   typeof XDmStore &
 *   typeof WorkspaceDataService &
 *   typeof ContentBankStore &
 *   typeof YouTubeStore} DataServiceFacade
 */

/** @type {DataServiceFacade} */
const DataService = Object.assign(
  ListingDataService,
  AccountDataService,
  AgentDataService,
  ChatStore,
  NotificationDataService,
  OperationDataService,
  ReportDataService,
  RuntimeDataService,
  ThreadsStore,
  ThreadsDmStore,
  ThreadsSearchStore,
  ThreadsAgentStore,
  ThreadsScheduleStore,
  InstagramStore,
  InstagramScheduleStore,
  XStore,
  XScheduleStore,
  XDmStore,
  WorkspaceDataService,
  ContentBankStore,
  YouTubeStore,
);

module.exports = DataService;
