/**
 * Brand tabs a person may see, per brand (Dec 2026). Set on the Users page, stored in kv "userProfiles"
 * as pages: { "<Brand>": ["overview", "sales", ...] }. A brand with no entry shows every tab (as before).
 * Role permissions still apply on top (Profit also needs the profit permission).
 *
 * "Client view" preset (Users page) = every tab EXCEPT Reports and Strategy.
 *
 * API_TABS: which tab(s) an /api path belongs to. A request is allowed when ANY of its tabs is visible for the
 * request's brand. Paths not listed (uploads, users, brand names, login...) are not tab-limited.
 */
const PAGE_KEYS = ['overview', 'sales', 'stock', 'ads', 'trends', 'profit', 'reports', 'strategy'];

const API_TABS = [
  // longest prefixes first is not needed: every entry is matched as "path === p || path starts with p + '/'"
  ['/api/brand-overview', ['overview']],
  ['/api/brand-notes', ['overview']],
  ['/api/product-photos', ['overview']],
  ['/api/products', ['stock', 'ads']],
  ['/api/summary', ['stock']],
  ['/api/product-names', ['stock']],
  ['/api/export', ['stock']],
  ['/api/inventory-data', ['stock']],
  ['/api/city-performance', ['sales']],
  ['/api/sales-summary', ['sales']],
  ['/api/product-sales', ['sales']],
  ['/api/product-city-sales', ['sales']],
  ['/api/brand-sales', ['sales']],
  ['/api/sales-history', ['sales']],
  ['/api/export-sales', ['sales']],
  ['/api/product-month-detail', ['sales']],
  ['/api/sales-months', ['sales', 'trends']],
  ['/api/sales-month-compare', ['trends']],
  ['/api/sales-month', ['trends']],
  ['/api/campaign-analysis', ['ads']],
  ['/api/campaign-detail', ['ads']],
  ['/api/campaign-keywords', ['ads']],
  ['/api/campaign-summary', ['ads']],
  ['/api/campaign-data', ['ads']],
  ['/api/export-campaign', ['ads']],
  ['/api/export-all', ['stock', 'sales', 'ads']],
  ['/api/brand-profit', ['profit']],
  ['/api/profit-view', ['profit']],
  ['/api/profit-product-cost', ['profit']],
  ['/api/profit-settings', ['profit']],
  ['/api/brand-other-costs', ['profit']],
  ['/api/brand-report', ['reports']],
  ['/api/strategy', ['strategy']],
];

/** The tabs an /api path belongs to, or null when the path is not tab-limited. */
function tabsForPath(path) {
  for (const [prefix, tabs] of API_TABS) {
    if (path === prefix || path.startsWith(prefix + '/')) return tabs;
  }
  return null;
}

module.exports = { PAGE_KEYS, API_TABS, tabsForPath };
