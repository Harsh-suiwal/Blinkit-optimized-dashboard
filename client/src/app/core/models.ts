export type PermKey = 'allBrands' | 'profit' | 'upload' | 'deleteData' | 'download' | 'manageUsers' | 'stockRules';

export interface Perms {
  allBrands: boolean;
  profit: boolean;
  upload: boolean;
  deleteData: boolean;
  download: boolean;
  manageUsers: boolean;
  /** Change the settings and exceptions of the Cities page. */
  stockRules: boolean;
}

/** From GET /api/me. brands is null when the role sees every brand. */
export interface User {
  id?: string;
  email: string;
  role: string;
  roleLabel?: string;
  name?: string;
  brands: string[] | null;
  perms: Perms;
  /** Set while a Super admin is using "View as": everything else here then describes the previewed person. */
  preview?: { name: string } | null;
}

/** One row of GET /api/users. */
export interface AdminUser {
  id: string;
  email: string;
  role: string;
  name: string;
  brands: string[];
  active: boolean;
  /** Last day of access (YYYY-MM-DD, Indian time), or '' for no end date. */
  accessUntil: string;
}

/** One line of the activity log (GET /api/users/log). */
export interface AccessLogEntry {
  at: string;
  by: string;
  who: string;
  what: string;
}

export interface RoleOption {
  value: string;
  label: string;
}

/** GET /api/users. */
export interface UsersResponse {
  /** False for an Admin: the lists below then hold only their own brands' people, and the roles they may give. */
  superAdmin: boolean;
  users: AdminUser[];
  roles: RoleOption[];
  brands: string[];
}

export interface ProductRow {
  productName: string;
  brandName?: string;
  warehouseName: string;
  totalStockAvailable: number;
  unitsSold7: number;
  unitsSold15: number;
  unitsSold30: number;
  unitsSold45: number | null;
  unitsSold60: number | null;
  incomingInventory: number;
  stockStatus: 'ok' | 'low' | 'out';
  stockHealth?: StockHealth;
}

/** What the stock is doing against demand, worked out by the server (parser/stockStatus.js). */
export interface StockHealth {
  key: 'healthy' | 'covered' | 'now' | 'urgent' | 'awaiting' | 'out' | 'nosales';
  label: string;          // the pill, e.g. "Reorder Now"
  needsAction: boolean;   // Reorder Now, Reorder Urgently, Awaiting Incoming or Out of Stock
  urgentAction: boolean;  // Reorder Urgently, Awaiting Incoming or Out of Stock (what the card counts)
  daysOfStock: number | null;
  pacePerDay: number;
  surge: boolean;
  line: string;           // the line under the pill
  surgeLine: string | null;   // the full surge sentence (also in the hover text)
  surgeBadge: string | null;  // the short version under the pill, e.g. "↑ Surge · 3.4 days left"
  tip: string;            // the working, shown on hover
}

export interface BrandUpload {
  date: string;
  fileName: string;
  from?: string | null;  // first / last order date this upload covers
  to?: string | null;
  soldFrom?: string;     // stock report only: units sold were filled in from the sales reports of these days
  soldTo?: string;
}

// ---- Cities page (GET /api/cities) ----
/** Settings behind "healthy stock"; days, except drop (percent) and min (units in 30 days). */
export interface CitySettings { lead: number; spare: number; high: number; highFalling: number; drop: number; min: number }
/** A product and / or city marked by hand. product = CityProduct.id or '' for every product, city '' = every city. */
export interface CityException {
  id: string;
  product: string;
  city: string;
  kind: 'ok' | 'order' | 'none' | 'own';
  low?: number;  // kind 'own': healthy stock in units
  high?: number;
  why: string;
  till: string;  // last day it counts, '' = no end
  by: string;
  at: string;
}
export interface CityRules {
  settings: CitySettings;
  exceptions: CityException[];
  defaults: CitySettings;
  limits: Record<keyof CitySettings, [number, number]>;
}
/** One product in one feeder city. */
export interface CityCell {
  stock: number;
  incoming: number;
  sold: [number, number, number]; // units in the last 7, 15 and 30 days
  days: number[] | null;          // units per day, oldest first; null when they come from the stock report
  revenue: number | null;         // rupees sold in the same days
  profit: number | null;          // before ad spend; null = no cost known, or no permission to see profit
}
export interface CityProduct { id: string; name: string; price: number | null; cells: Record<string, CityCell> }
export interface CityData {
  brand: string;
  today: string;
  canEdit: boolean;
  feeders: string[];
  soldFrom: 'sales' | 'stock';
  from: string | null;
  to: string | null;
  days: number;
  missingMonths: string[]; // 'YYYY-MM' of months to upload once more
  hasSales: boolean;
  stock: { date: string | null } | null;
  unknown: { warehouses: string[]; supplyCities: string[] };
  customers: Record<string, [string, number][]>;
  products: CityProduct[];
  rules: CityRules;
}

/** What the Sales tab is showing: the latest upload, or one chosen month (GET /api/city-performance). */
export interface SalesView {
  mode: 'latest' | 'month';
  monthKey: string;      // YYYY-MM, '' when the latest upload spans several months
  label: string;         // e.g. "October 2026"
  from: string | null;   // first / last order date in the numbers shown
  to: string | null;
  partial: boolean;      // the orders don't cover every day of that month
  fileNames: string[];
  comparesPrevious: boolean;
}

export interface InventorySummary {
  date?: string | null;
  totalUnitsSold30: number;
  totalStock: number;
  productCount: number;
  lowOrOutCount: number;
}

export interface CityRow {
  city: string;
  revenue: number;
  units: number;
  orderCount?: number;
  avgOrderValue?: number;
  topProduct?: string | null;
  topProductRevenue?: number;
  tier?: 'top' | 'low' | string;
  revenueChangePct?: number | null;
  previousRevenue?: number | null;
}

export interface SalesBrandRow {
  brandName: string;
  revenue: number;
  units: number;
}

export interface SalesSummary {
  date?: string | null;
  totalRevenue: number;
  totalUnits: number;
  totalOrders: number;
  cityCount: number;
  topCity: string | null;
}

export interface ProductSalesRow {
  productName: string;
  brandName?: string;
  revenue: number;
  units: number;
  orderCount: number;
  topCity?: string | null;
  cities: CityRow[];
}

export interface ProductCitySalesRow extends CityRow {
  productName: string;
  brandName?: string;
}

export interface CampaignPeriod {
  periodKey: string;
  periodLabel: string;
  /** First and last day in the report, and the days between them without a row (absent when the chosen brand has no ads in it). */
  from?: string;
  to?: string;
  missingDays?: string[];
}

export type CampaignSheetType = 'PRODUCT_BOOSTING' | 'PRODUCT_RECOMMENDATION';
export type CampaignSheetFilter = CampaignSheetType | 'ALL';

/** Summed metrics; ratios are recomputed from the sums on the server. */
export interface CampaignMetrics {
  adSpend: number;
  sales: number;
  directSales: number;
  indirectSales: number;
  roas: number | null;
  directRoas: number | null;
  rosPerUnit: number | null;
  cpm: number | null;
  impressions: number;
  directAtc: number;
  indirectAtc: number;
  atc: number;
  directQtySold: number;
  indirectQtySold: number;
  qtySold: number;
  newUsersAcquired: number;
}

export interface CampaignRow extends CampaignMetrics {
  campaignId: string;
  campaignName: string;
  brandName: string;
  sheetType: CampaignSheetType;
  targetingTypes: string[];
  activeDays: number;
  tier?: 'top' | 'low' | 'mid' | string;
}

/** A keyword / category or a campaign judged by parser/keywordVerdict.js (GET /api/campaign-keywords). */
export interface KeywordJudgement {
  verdict: KeywordVerdict;
  decision: string;   // Good, Promising, Tweak, Stop, Too early
  signal: string;     // why, e.g. "₹2340 spent, no sales"
  action: string;
}

export interface CampaignKeywordRow extends KeywordJudgement {
  key: string;        // sheetType|campaignId, the campaign list's row key
  campaignName: string;
  sheetType: CampaignSheetType;
  targetingType: string;
  targetingValue: string;
  adSpend: number;
  sales: number;
  qtySold: number;
  roas: number | null;
}

export interface CampaignKeywords {
  periodKey: string | null;
  rules: { targetRoas: number; stopRoas: number; minSpend: number; minSales: number };
  keywords: CampaignKeywordRow[];
  campaigns: (KeywordJudgement & { key: string })[];
}

export interface CampaignBrandRow extends CampaignMetrics {
  brandName: string;
  campaignCount: number;
}

export interface CampaignTargetingRow extends CampaignMetrics {
  targetingType: string;
  targetingValue: string;
}

export interface CampaignDailyRow extends CampaignMetrics {
  date: string;
}

/** One campaign on one day, for the Advertising trend chart. `key` is sheetType|campaignId (the campaign list's row key). */
export interface CampaignDailyPoint {
  key: string;
  date: string;
  adSpend: number;
  sales: number;
  impressions: number;
  atc: number;
  qtySold: number;
}

export interface CampaignSummary {
  totalAdSpend: number;
  totalSales: number;
  overallRoas: number | null;
  directRoas: number | null;
  totalUnits: number;
  totalCampaigns: number;
  bestCampaign: { name: string; roas: number } | null;
  worstCampaign: { name: string; roas: number } | null;
  totalImpressions: number;
  totalAtc: number;
  totalDirectAtc: number;
  totalIndirectAtc: number;
  totalNewUsers: number;
}

export interface CampaignUploadPlanItem {
  periodKey: string;
  periodLabel: string;
  sheetType: CampaignSheetType;
  brandName: string;
  incoming: { rowCount: number; from: string; to: string };
  existing: { rowCount: number; from: string; to: string } | null;
  /** Stored campaigns of this period/sheet that are not in the new file (they will be removed). */
  removedCampaigns: { campaignId: string; campaignName: string }[];
}

export interface CampaignUploadPreview {
  ok: boolean;
  dryRun: true;
  plan: CampaignUploadPlanItem[];
  rowCount: number;
  /** Campaigns whose brand resolves to "Unknown". */
  unresolved: { campaignId: string; campaignName: string; sheetType: CampaignSheetType }[];
  skippedRows: number;
  unrecognisedSheets: string[];
}

export interface CampaignUploadResult {
  ok: boolean;
  duplicate?: boolean;
  skipped?: boolean;
  periodKeys: string[];
  sheetTypes: CampaignSheetType[];
  rowCount: number;
  skippedRows: number;
  unrecognisedSheets: string[];
  latestPeriodKey: string;
}

/** One month of sales for a brand (or all brands combined), from GET /api/sales-months. */
export interface SalesMonth {
  monthKey: string;      // YYYY-MM
  label: string;         // e.g. "October 2026"
  from: string;          // first order date in that month (YYYY-MM-DD)
  to: string;            // last order date in that month
  partial: boolean;      // the orders don't cover every day of the month
  revenue: number;
  units: number;
  orderCount: number;
  avgOrderValue: number;
  brands: string[];
}

export interface MonthMetrics {
  revenue: number;
  units: number;
  orderCount: number;
  avgOrderValue: number;
}

export interface SalesMonthColumn extends MonthMetrics {
  monthKey: string;
  label: string;
  from: string;
  to: string;
  partial: boolean;
}

/** GET /api/sales-month-compare: months oldest first; byMonth is keyed by monthKey (missing = no sales). */
export interface SalesMonthComparison {
  months: SalesMonthColumn[];
  cities: { city: string; byMonth: Record<string, MonthMetrics> }[];
  products: { productName: string; brandName: string; byMonth: Record<string, MonthMetrics> }[];
}

export interface SalesMonthUploadResult {
  ok: boolean;
  duplicate?: boolean;
  skipped?: boolean;
  months?: { brandName: string; monthKey: string; label: string; orderCount: number; revenue: number }[];
  /** Months in the file that were not saved: only the 1st of the next month, or fewer days than what is stored. */
  leftOut?: { brandName: string; monthKey: string; label: string; from: string; to: string; orderCount: number; reason: 'next-month' | 'fuller-month' }[];
  skippedRows?: number;
}

/** [day of the month, revenue, units, orders] */
export type SalesDay = [number, number, number, number];

/** GET /api/sales-days: one month day by day. `days` is empty while a brand in `missing` still has to be uploaded again. */
export interface SalesDays {
  monthKey: string;
  label: string;
  from: string;
  to: string;
  partial: boolean;
  daysInMonth: number;
  missing: string[];
  brands: { brandName: string; from: string; to: string }[];
  days: SalesDay[];
  products: { productName: string; brandName: string; days: SalesDay[] }[];
}

/** GET /api/brand-overview: a section is null when nothing was uploaded for the brand. */
export interface BrandOverview {
  brand: string;
  sales: {
    date: string | null;
    fileName: string | null;
    from: string | null;   // first order date covered (null for uploads made before this was recorded)
    to: string | null;     // last order date covered
    monthKey?: string;     // only when a month was requested
    partial?: boolean;     // only when a month was requested: its orders don't cover every day
    totalRevenue: number;
    totalUnits: number;
    totalOrders: number;
    avgOrderValue: number;
    cityCount: number;
    productCount: number;
    topCities: { city: string; revenue: number; sharePct: number }[];
    topProducts: { productName: string; revenue: number; units: number; sharePct: number }[];
  } | null;
  inventory: {
    date: string | null;
    fileName: string | null;
    productCount: number;
    listingCount: number;
    totalStock: number;
    unitsSold30: number;
    outOfStock: number;
    lowStock: number;
    topSellers: { productName: string; unitsSold30: number; stock: number }[];
  } | null;
  campaign: {
    periodKey: string;
    periodLabel: string;
    date: string | null;    // when the report was uploaded
    from: string;           // first and last day in the report, and the days between them without a row
    to: string;
    missingDays: string[];
    adSpend: number;
    sales: number;
    roas: number | null;
    impressions: number;
    atc: number;
    qtySold: number;
    newUsersAcquired: number;
    campaignCount: number;
    bestCampaign: { name: string; roas: number } | null;
  } | null;
  months: SalesMonth[];
}

/** GET /api/brand-profit (admin). Money fields are null for a month where no sold product has a cost row. */
export interface ProfitUnmatchedProduct {
  productName: string;
  revenue: number;
  units: number;
}

export interface ProfitMonth {
  monthKey: string;
  label: string;
  from: string;
  to: string;
  partial: boolean;
  status: 'ok' | 'incomplete' | 'no-costs';
  grossSales: number;
  units: number;
  matchedUnits: number;
  matchedRevenuePct: number | null;
  netSales: number | null;
  productCost: number | null;
  fees: number | null;
  adSpend: number;
  adDataMissing: boolean;
  otherCosts: number;
  totalCosts: number | null;
  profit: number | null;
  marginPct: number | null;
  roiPct: number | null;
  unmatchedProducts: ProfitUnmatchedProduct[];
}

export interface ProfitTotals {
  months: number;
  incompleteMonths: number;
  grossSales: number;
  units: number;
  netSales: number;
  productCost: number;
  fees: number;
  adSpend: number;
  otherCosts: number;
  totalCosts: number;
  profit: number;
  marginPct: number | null;
  roiPct: number | null;
}

export interface ProfitProduct {
  productName: string;
  units: number;
  grossSales: number;
  netSales: number;
  productCost: number;
  fees: number;
  profitBeforeAds: number;
  profitPerUnit: number | null;
  sellingPrice: number;
  taxPct: number;
  commissionPct: number;
  listUnitProfit: number;
}

export interface BrandProfit {
  brand: string;
  hasCosts: boolean;
  costsUpload: { fileName: string; uploadedAt: string; productCount: number } | null;
  months: ProfitMonth[];
  totals: ProfitTotals | null;
  products: ProfitProduct[];
  unmatchedProducts: ProfitUnmatchedProduct[];
}

export interface BrandCostsUploadResult {
  ok: boolean;
  productCount: number;
  skippedRows: number;
  /** 'listing' = Blinkit Product Listing report (fills MRP, price, commission); 'costSheet' = the older cost sheet. */
  kind?: 'listing' | 'costSheet';
  /** Product names read from the file (listing reports only). */
  names?: string[];
}

/** GET /api/profit-view: the Profit tab. Every money figure is a whole rupee; rows add up to `totals`. */
export type ProfitGroup = 'month' | 'product' | 'city';

export interface ProfitSettings {
  defaultTaxPct: number;
  defaultCommissionPct: number;
  inwardFee: number;
  fulfilmentFee: number;
  storageFee: number;
}

export interface ProfitViewFigures {
  units: number;
  gross: number;
  gst: number;
  net: number;
  /** Net sales of products with no COGS yet: shown, but left out of the profit. */
  leftOut: number;
  leftOutGross: number;
  leftOutUnits: number;
  cogs: number;
  /** Blinkit fees without storage: commission + inward + fulfilment. */
  fees: number;
  storage: number;
  ads: number;
  other: number;
  profit: number;
  marginPct: number | null;
}

export interface ProfitViewRow extends ProfitViewFigures {
  key: string;
  label: string;
  partial: boolean;
  adMissing: boolean;
  changeGrossPct?: number | null;
  changeProfitPct?: number | null;
}

export interface ProfitViewCheck {
  id: string;
  label: string;
  expected: number;
  actual: number;
  ok: boolean;
}

export interface ProfitViewMonthCost {
  monthKey: string;
  label: string;
  partial: boolean;
  adSpend: number;
  adSpendExact: number | null;
  adMissing: boolean;
  otherCosts: number;
  adShare: number;
  otherShare: number;
}

/** The Listing table's calculated columns for one product; a figure is null while the numbers it needs are not typed. */
export interface ProfitListingFigures {
  hasPrice: boolean;
  discountPct: number | null;
  gstValue: number | null;
  commissionValue: number | null;
  feesValue: number | null;
  feesPct: number | null;
  leftValue: number | null;
}

export interface ProfitViewInputProduct {
  productName: string;
  units: number;
  gross: number;
  cogs: number | null;
  cogsSource: 'typed' | 'sheet' | null;
  hasCogs: boolean;
  taxPct: number;
  taxIsDefault: boolean;
  commissionPct: number;
  commissionIsDefault: boolean;
  mrp: number | null;
  sellingPrice: number | null;
  listing: ProfitListingFigures;
}

export interface ProfitView {
  brand: string;
  groupBy: ProfitGroup;
  includeAds: boolean;
  filters: { months: string[]; products: string[] | null; cities: string[] | null };
  available: {
    months: { monthKey: string; label: string; partial: boolean; cityDataMissing: boolean; gross: number }[];
    products: { key: string; productName: string; gross: number; hasCogs: boolean }[];
    cities: { city: string; gross: number }[];
  };
  rows: ProfitViewRow[];
  totals: ProfitViewFigures;
  brandCosts: { adSpend: number; adSpendExact: number | null; otherCosts: number; wholeBrand: boolean; months: ProfitViewMonthCost[] };
  notes: {
    leftOutProducts: { productName: string; units: number; gross: number }[];
    partialMonths: string[];
    adMissingMonths: string[];
    cityGapMonths: string[];
    unallocated: { monthKey: string; label: string; ads: number; other: number }[];
  };
  checks: ProfitViewCheck[];
  inputs: {
    settings: ProfitSettings;
    defaults: ProfitSettings;
    products: ProfitViewInputProduct[];
    otherCosts: { monthKey: string; label: string; partial: boolean; amount: number }[];
  };
}

export interface ProfitViewQuery {
  groupBy: ProfitGroup;
  /** Months to include; empty lets the server pick the latest full month. */
  months: string[];
  /** Names to keep; null = every product / city. */
  products: string[] | null;
  cities: string[] | null;
  includeAds: boolean;
}

export type ProfitProductField = 'cogs' | 'taxPct' | 'commissionPct' | 'mrp' | 'sellingPrice';
/** GET /api/product-month-detail: the Sales > Month by month tab. Without `product` it returns only the names. */
export interface ProductMonthNames {
  products: string[];
}

export interface ProductMonthCity {
  city: string;
  revenue: number;
  units: number;
  orderCount: number;
  avgOrderValue: number;
  sharePct: number;
}

/** This product only, before ad spend. Null when the product has no cost-sheet row or the server hides profit. */
export interface ProductMonthProfit {
  netSales: number | null;
  productCost: number | null;
  fees: number | null;
  profitBeforeAds: number | null;
  profitPerUnit: number | null;
  marginPct: number | null;
}

export interface ProductMonthRow {
  monthKey: string;
  label: string;
  from: string;
  to: string;
  partial: boolean;
  revenue: number;
  units: number;
  orderCount: number;
  avgOrderValue: number;
  cityDataMissing: boolean;
  topCity: { city: string; revenue: number; sharePct: number } | null;
  cities: ProductMonthCity[];
  profit: ProductMonthProfit | null;
}

/** The whole brand's month (not the product): profit before and after ad spend. */
export interface ProductMonthBrandRow {
  monthKey: string;
  label: string;
  partial: boolean;
  status: 'ok' | 'incomplete' | 'no-costs';
  netSales: number | null;
  profitBeforeAds: number | null;
  adSpend: number;
  adDataMissing: boolean;
  otherCosts: number;
  profitAfterAds: number | null;
  marginPct: number | null;
}

export interface ProductMonthBrandTotals {
  months: number;
  incompleteMonths: number;
  netSales: number;
  profitBeforeAds: number;
  adSpend: number;
  otherCosts: number;
  profitAfterAds: number;
  marginPct: number | null;
}

export interface ProductMonthDetail {
  brand: string;
  product: string;
  profitVisible: boolean;
  months: ProductMonthRow[];
  brandMonths: ProductMonthBrandRow[];
  brandTotals: ProductMonthBrandTotals | null;
  /** Set when several products were ticked (POST): how many of them have monthly data. */
  productCount?: number;
  /** True when "orders" is each ticked product's orders added up (an order with two of them counts twice). */
  ordersOverlap?: boolean;
  /** How many ticked products have no cost-sheet row; their profit is not in the profit figures. */
  profitMissing?: number;
}

/** DELETE /api/brand (admin): what a brand wipe removed. */
export interface BrandWipeResult {
  ok: boolean;
  brand: string;
  removed: { stockRows: number; stockHistory: number; salesRows: number; months: number; campaignRows: number; costSheet: boolean; typed: boolean };
}

/** GET /api/uploads-overview (admin): what is uploaded for each brand, and which uploads can still be undone. */
export type UploadKind = 'inventory' | 'sales' | 'salesMonthly' | 'campaign' | 'costs';

export interface UploadsBrandRow {
  brand: string;
  stock: { fileName: string; date: string } | null;
  sales: { fileName: string; date: string; from: string | null; to: string | null } | null;
  monthly: { months: number; first: string; last: string; fileName: string; date: string } | null;
  advertising: { periods: string[]; fileName: string; date: string } | null;
  costs: { fileName: string; date: string; productCount: number } | null;
  /** True when something was typed in by hand for this brand on the Profit tab (COGS and the like). */
  typed?: boolean;
}

export interface UploadsUndoItem {
  kind: UploadKind;
  label: string;
  fileName: string;
  at: string;
  brands: string[];
}

export interface UploadsOverview {
  brands: UploadsBrandRow[];
  undo: UploadsUndoItem[];
}

export interface UploadUndoResult {
  ok: boolean;
  kind: UploadKind;
  label: string;
  fileName: string;
  brands: string[];
}

/** GET /api/brand-report: everything the client Report slides need for one brand. A section is null when its data was not uploaded. */
export interface ReportMonthRef { monthKey: string; label: string; hasSales: boolean; hasAds: boolean; units: number | null; }
export interface ReportSalesMonth {
  monthKey: string; label: string; from: string; to: string; days: number; fullDays: number; partial: boolean;
  units: number; revenue: number; orders: number; aov: number; unitsPerDay: number;
  products: { name: string; units: number; revenue: number; orders: number }[];
  cities: { city: string; revenue: number; units: number }[]; cityCount: number;
}
export interface ReportProductRow {
  name: string; perMonth: number[]; prevPerDay: number | null; latestPerDay: number; rateChangePct: number | null;
  mixPct: number; runRate: number; latestUnits: number;
}
export interface ReportShareSplit { label: string; units: number; topUnits: number; restUnits: number; top1: number | null; top2: number | null; rest: number | null; topShare: number | null; }
export interface ReportSales {
  months: ReportSalesMonth[]; latest: ReportSalesMonth; previous: ReportSalesMonth | null;
  rows: ReportProductRow[]; rateChangePct: number | null; multiple: number | null;
  projection: { units: number; perDay: number; days: number } | null;
  concentration: {
    top: string[]; previous: ReportShareSplit; latest: ReportShareSplit; topPerDay: { previous: number; latest: number };
    restPerDay: { previous: number; latest: number }; totalPerDay: { previous: number; latest: number }; topChange: number; restChange: number; netChange: number;
  } | null;
  productCount: number;
}
export interface ReportCampaign { name: string; type: string; spend: number; units: number; sales: number; roas: number | null; spendPerUnit: number | null; status: string; }
export interface ReportAdsMonth {
  periodKey: string; label: string; from: string; to: string; days: number; activeDays: number;
  spend: number; sales: number; units: number; impressions: number; atc: number; roas: number | null;
  spendPerUnit: number | null; spendPerRupee: number | null; spendPer1000: number | null; revenuePer1000: number | null; salesPerUnit: number | null;
  byType: { sheetType: string; label: string; spend: number }[]; campaigns: ReportCampaign[]; campaignCount: number;
}
export interface ReportAds {
  months: ReportAdsMonth[]; latest: ReportAdsMonth | null; previous: ReportAdsMonth | null;
  change: { spend: number | null; impressions: number | null; units: number | null; sales: number | null; roas: number | null; spendPerUnit: number | null; spendPerRupee: number | null; spendPer1000: number | null; revenuePer1000: number | null } | null;
}
export interface ReportWeekdayRow { weekday: string; short: string; daysWithData: number; impressions: number; atc: number; units: number; revenue: number; spend: number; roas: number | null; spendPerUnit: number | null; }
export interface ReportWeekday {
  days: ReportWeekdayRow[]; totals: { daysWithData: number; impressions: number; atc: number; units: number; revenue: number; spend: number; roas: number | null };
  winners: string[]; priorities: string[]; winnerShare: { spend: number; units: number }; priorityShare: { spend: number; units: number };
}
export interface ReportFunnel { impressions: number; atc: number; units: number; spend: number; atcRatePct: number | null; unitsPerAtcPct: number | null; spendPerAtc: number | null; spendPerUnit: number | null; }
export type KeywordVerdict = 'good' | 'tweak' | 'bad' | 'early';
export interface ReportKeyword {
  keyword: string; spend: number; units: number; sales: number; roas: number | null; impressions: number;
  verdict: KeywordVerdict; decision: string; tone: 'green' | 'red' | 'amber' | 'grey'; evidence: string; signal: string; action: string;
  campaigns: string[]; campaignCount: number; matchTypes: string[];
}
/** One verdict group: count, spend and sales cover every keyword in it; `items` are the biggest spenders (at most 8). */
export interface ReportKeywordGroup { count: number; spend: number; units: number; sales: number; roas: number | null; sharePct: number; items: ReportKeyword[]; }
/** `rules` come from parser/keywordVerdict.js, the one place the benchmark (for example 2.7x) is set. */
export interface ReportKeywords {
  total: number; spend: number;
  rules: { targetRoas: number; stopRoas: number; minSpend: number; minSales: number };
  groups: Record<KeywordVerdict, ReportKeywordGroup>;
}
export interface ReportStock { products: { name: string; stock: number; sold30: number; lowOrOut: number; rows: number }[]; totals: { stock: number; sold30: number; listings: number; lowOrOut: number; products: number }; }
export interface ReportProfit {
  months: { label: string; partial: boolean; netSales: number | null; productCost: number | null; fees: number | null; adSpend: number; otherCosts: number; totalCosts: number | null; profit: number | null; marginPct: number | null; roiPct: number | null; adDataMissing: boolean }[];
  totals: { netSales: number; totalCosts: number; profit: number; adSpend: number };
  contributionMarginPct: number | null; breakEvenRoas: number | null;
  products: { name: string; units: number; profitPerUnit: number | null; listUnitProfit: number; marginPct: number | null }[];
}
/** The report's "Catalogue and fee structure" section: products with a selling price typed in the Listing table. */
export interface ReportListingRow {
  name: string; units: number; mrp: number | null; sellingPrice: number; taxPct: number;
  commissionPct: number | null; fulfilment: number; inward: number;
  discountPct: number | null; gstValue: number | null; commissionValue: number | null;
  feesValue: number | null; feesPct: number | null; leftValue: number | null;
}
export interface ReportListing {
  rows: ReportListingRow[];
  settings: { fulfilment: number; inward: number; storage: number };
  heaviest: { name: string; feesPct: number; commissionPct: number | null } | null;
  lightest: { name: string; feesPct: number; commissionPct: number | null } | null;
  commissionRange: { min: number; max: number } | null;
  missingPrice: number;
  missingCommission: number;
}
export interface BrandReport {
  brand: string; generatedOn: string; availableMonths: ReportMonthRef[]; selectedMonths: string[];
  sales: ReportSales | null; ads: ReportAds | null; weekday: ReportWeekday | null; funnel: ReportFunnel | null;
  keywords: ReportKeywords | null; stock: ReportStock | null; profit: ReportProfit | null; listing: ReportListing | null;
  coverage: { sales: { from: string; to: string } | null; ads: { label: string; from: string; to: string }[]; adDays: number };
  insights: {
    decisions: string[]; management: { continue: string[]; optimize: string[]; restrict: string[]; fix: string[]; measure: string[] };
    trajectory?: string; products?: string; concentration?: string; ads?: Record<string, string>; efficiency?: string; weekday?: string; funnel?: string;
  };
  available: { sales: boolean; trajectory: boolean; concentration: boolean; ads: boolean; efficiency: boolean; weekday: boolean; funnel: boolean; keywords: boolean; stock: boolean; profit: boolean; listing: boolean };
}

// ---- Strategy tab (append to the end of client/src/app/core/models.ts) ----
export type StrategyStatus = 'g' | 'a' | 'r' | 'na' | 'n';
export type StrategySource = 'raw' | 'dashboard' | 'both';
 
export interface StrategyInputs {
  compliance?: 'confirmed' | 'doubt';
  title?: string; description?: string; specs?: string; cities?: string;
  imageCount?: number; mrp?: number; price?: number; rating?: number; reviewCount?: number; adBudget?: number;
  firstImageHasText?: boolean;
}
/** value = headline number, note = what it means now, rule = what makes it green/amber/red, fix = what to do. */
export interface StrategyPill { key: string; name: string; status: StrategyStatus; value: string; note: string; rule: string; fix: string; }
export interface StrategyAction { area: string; status: StrategyStatus; title: string; why: string; result: string; }
export interface StrategyRow { id: string; title: string; status: StrategyStatus; value: string; summary: string; rule: string; fix: string; points: string[]; link: string; }
export interface StrategyReportInfo { id: string; at: string; product: string; source: StrategySource; model: string; filled: number; }
export interface StrategyFailure { at: string; model: string; reason: string; sample: string; }
export interface StrategyQuota { available: boolean; remaining?: number; limit?: number; used?: number; }
export interface StrategyPillar { id: string; title: string; why: string; musts: string[]; stop: string; status: StrategyStatus; facts: string[]; }
export interface StrategyMonth { id: string; title: string; focus: string; actions: string[]; gate: string; }
export interface StrategyModule { id: string; name: string; use: string; needs: { text: string; ok: boolean | null }[]; ready: boolean | null; }
export interface StrategyScorecard {
  plan: { pillars: StrategyPillar[]; months: StrategyMonth[]; modules: StrategyModule[] };
  ticks: Record<string, boolean>;
  talkingBuiltin: boolean;
  brand: string;
  products: string[];
  hero: string;
  pills: StrategyPill[];
  actions: StrategyAction[];
  missing: { key: string; label: string }[];
  rows: StrategyRow[];
  inputs: StrategyInputs;
  auto: StrategyInputs;
  modules: Record<string, string>;
  moduleRows: { id: string; title: string; summary: string; points: string[] }[];
  reports: StrategyReportInfo[];
  selectedId: string;
  hasDraft: boolean;
  failed: StrategyFailure[];
  failedCount: number;
  last: { at: string; source: StrategySource; product: string; modules: string[]; model: string; builtin: boolean } | null;
  talkingPoints: string[];
  assumptions: string[];
}

/**
 * One note on a brand (GET /api/brand-notes), tied to the user who wrote it. canEdit: this account wrote it, or is an admin.
 * canHide: this account is an admin. Hidden notes are sent to admins only; hiddenBy / hiddenAt say who hid it and when.
 */
export interface BrandNote {
  id: string;
  brand: string;
  body: string;
  urgent: boolean;
  author: string;
  mine: boolean;
  canEdit: boolean;
  canHide: boolean;
  hidden: boolean;
  hiddenBy: string;
  hiddenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Extra settings for an upload call in ApiService (shared/upload-box.component.ts fills them in). */
export interface UploadOptions {
  /** Bytes of the file sent so far, from HttpClient's reportProgress. */
  onProgress?: (loaded: number, total: number) => void;
  /** Aborting it cancels the request (only useful while the file is still being sent). */
  signal?: AbortSignal;
  /** Adds ?force=1: uploads again a file the duplicate guard already saw today. */
  force?: boolean;
}
