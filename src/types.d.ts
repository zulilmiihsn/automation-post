export type RunMode = "all" | "viral" | "marketplace" | "comment" | "chat";

export interface Account {
  id: string;
  name: string;
  profile: string;
  fbName?: string | null;
  fbPic?: string | null;
  targetGroups?: string[];
  linked?: boolean | number;
  isActive?: boolean | number;
  e2ee_pin?: string;
}

export interface Listing {
  id: number;
  title: string;
  price?: number;
  description?: string;
  category?: string;
  condition?: string;
  availability?: string;
  location?: string;
  tags?: string;
  sku?: string;
  targetGroup?: string;
  maxGroups?: number;
  status?: string;
  isActive?: boolean | number;
  photoDir?: string;
  photos?: string[];
  selectedPhotos?: string[];
  attributes?: Record<string, any>;
  autoFeed?: boolean | number;
  postMarketplace?: boolean | number;
  existingPostUrl?: string | null;
  photoUsage?: Record<string, number>;
}

export interface SelectorHealthEntry {
  ok: number;
  fail: number;
  fallback: number;
  lastResort: boolean;
  lastOkAt?: string;
  lastFailAt?: string;
  lastSelector?: string;
  fallbackRate: number;
  status: "healthy" | "degraded" | "failing";
}

export interface SelectorHealthSummary {
  total: number;
  healthy: number;
  degraded: number;
  failing: number;
  degradedKeys: string[];
  failingKeys: string[];
  selectors: Record<string, SelectorHealthEntry>;
}

declare global {
  interface Window {
    __viralGroupClick?: any;
    __viralGroupClickObserver?: EventListener | null;
    __threadsPublishConfirmation?: any;
  }
}
