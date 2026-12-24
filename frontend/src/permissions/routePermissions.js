import { matchPath } from 'react-router-dom';

// UI mappings only. Missing workbook mappings fail closed; no permissions are
// inferred from a role name. Browser-only modules remain browser-only.
const groups = {
  dashboard: ['/', '/erp-dashboard'],
  leads: ['/leads', '/leads/create', '/editLead/:id', '/opportunities', '/enquiry', '/followup', '/converted', '/convertedView/:id', '/view/:type/:id', '/leadsHistory', '/leadsHistoryView'],
  quotations: ['/quotation', '/addQuotation/:id'],
  customers: ['/account', '/accountView/:id'],
  purchase_requests: ['/purchase-request', '/purchase-requisitions', '/rfqs', '/procurement/rfq/create', '/procurement/rfqs/:id'],
  purchase_orders: ['/procurement/purchase-orders', '/procurement/purchase-orders/:id'],
  goods_receipt_grn: ['/procurement/grns', '/procurement/grns/create', '/procurement/grns/:id'],
  supplier_bills: ['/procurement/purchase-bills', '/procurement/purchase-bills/new', '/procurement/purchase-bills/:id', '/accounts-payable', '/accounts-payable/:id'],
  supplier_payments: ['/supplier-payments', '/supplier-payments/:id'],
  invoices: ['/invoice-management'],
  customer_payments: ['/customer-payments', '/subscriptions'],
  dispatch: ['/delivery', '/delivery/edit/:id', '/dispatch-orders', '/packing-list', '/vehicle-allocation', '/shipment-tracking', '/delivery-challan', '/delivery-confirmation', '/transporters-master', '/returns'],
  bom_engineering: ['/bom'], production_planning: ['/production-planning'], work_orders: ['/work-orders'],
  production: ['/production-orders', '/material-issue', '/assembly-process', '/quality-control', '/finished-goods-entry', '/production-costing'],
  products: ['/product-master/products', '/product-master/raw-materials', '/product-master/components'],
  product_categories: ['/product-settings/categories', '/product-settings/subcategories', '/product-settings/brands', '/product-settings/units', '/product-settings/hsn-codes'],
  warehouse_store: ['/product-settings/warehouses'],
  inventory_stock: ['/inventory/overview', '/inventory/stock-in', '/inventory/stock-out', '/inventory/transactions', '/inventory/reorder-alerts'],
  stock_transfer: ['/inventory/transfer'], stock_adjustment: ['/inventory/audit'],
  ticket_support: ['/ticket', '/tickets', '/tickets/:id'],
  reports: ['/report'], audit_log: ['/activityLogs'],
  user_management: ['/users', '/usersView', '/createUser', '/trash'],
  role_permission_settings: ['/permission-management'],
};
const entries = Object.entries(groups).flatMap(([module, paths]) => paths.map((path) => ({ path, module })));
const normalizePath = (pathname) => typeof pathname === 'string' && pathname.startsWith('/')
  ? pathname.toLowerCase().replace(/\/+$/, '') || '/'
  : null;
// UI visibility follows the backend-derived Inventory resource scope; it is
// independent from workbook action grants and never authorizes API requests.
export function inventoryScopeVisible(pathname, inventoryScope) {
  const path = normalizePath(pathname);
  return !path?.startsWith('/inventory/') || ['company_wide', 'warehouse_membership'].includes(inventoryScope);
}
export function routeModule(pathname) {
  const normalized = normalizePath(pathname);
  if (!normalized) return null;
  if (['/profile', '/calendar'].includes(normalized)) return 'self';
  return entries.find(({ path }) => matchPath({ path, end: true }, normalized))?.module || null;
}

export function routeVisible(pathname, can, accessProfile = 'established') {
  const lower = normalizePath(pathname);
  const module = routeModule(lower);
  if (!module) return false;
  if (module === 'products' && (!can('products', 'view') || !can('product_categories', 'view'))) return false;
  if (lower?.startsWith('/inventory/')) {
    // All existing Inventory API variants consume these shared sources,
    // including the established company-wide paths.
    if (!can('products', 'view') || !can('product_categories', 'view') || !can('warehouse_store', 'view')) return false;
    if (lower === '/inventory/transactions' && accessProfile === 'established' && !can('user_management', 'view')) return false;
  }
  if (accessProfile === 'personal') {
    const allowed = new Set(['dashboard', 'leads', 'quotations', 'customers', 'ticket_support', 'reports', 'user_management', 'role_permission_settings', 'warehouse_store', 'self']);
    if (lower === '/inventory/overview') return can('inventory_stock', 'view') && can('products', 'view') && can('product_categories', 'view') && can('warehouse_store', 'view');
    if (lower === '/inventory/transactions' || lower === '/inventory/reorder-alerts') return can('inventory_stock', 'view') && can('products', 'view') && can('product_categories', 'view') && can('warehouse_store', 'view');
    if (lower === '/inventory/transfer') return can('stock_transfer', 'view') && can('stock_transfer', 'create') && can('inventory_stock', 'view') && can('products', 'view') && can('product_categories', 'view') && can('warehouse_store', 'view');
    if (lower === '/inventory/stock-in' || lower === '/inventory/stock-out') return can('inventory_stock', 'view') && can('inventory_stock', 'create') && can('products', 'view') && can('product_categories', 'view') && can('warehouse_store', 'view');
    if (lower === '/inventory/audit') return can('stock_adjustment', 'view') && can('stock_adjustment', 'create') && can('inventory_stock', 'view') && can('products', 'view') && can('product_categories', 'view') && can('warehouse_store', 'view');
    if (lower === '/purchase-requisitions') return can('purchase_requests', 'view') && can('products', 'view') && can('user_management', 'view');
    if (module === 'products' || module === 'product_categories') return can('products', 'view') && can('product_categories', 'view') && can('inventory_stock', 'view') && can('warehouse_store', 'view');
    if (!allowed.has(module) || lower === '/calendar' || lower === '/trash' || lower === '/createuser' || lower === '/erp-dashboard') return false;
  } else if (accessProfile !== 'established') return false;
  if (lower === '/createuser') return can('user_management', 'view') && can('user_management', 'create') && can('role_permission_settings', 'assign');
  const creates = { '/leads/create': 'leads', '/procurement/rfq/create': 'purchase_requests', '/procurement/grns/create': 'goods_receipt_grn', '/procurement/purchase-bills/new': 'supplier_bills' };
  if (creates[lower]) return can(creates[lower], 'view') && can(creates[lower], 'create');
  const inventoryCreates = { '/inventory/stock-in': 'inventory_stock', '/inventory/stock-out': 'inventory_stock', '/inventory/transfer': 'stock_transfer', '/inventory/audit': 'stock_adjustment' };
  if (inventoryCreates[lower]) return can(inventoryCreates[lower], 'view') && can(inventoryCreates[lower], 'create');
  if (lower === '/report') return can('reports', 'view') && can('leads', 'view');
  if (lower.startsWith('/editlead/')) return can('leads', 'view') && can('leads', 'edit');
  if (lower.startsWith('/addquotation/')) return can('quotations', 'view') && can('quotations', 'edit') && can('leads', 'edit');
  if (lower === '/quotation' || lower.startsWith('/view/quotation/')) return can('quotations', 'view') && can('leads', 'view');
  if (lower === '/ticket') return can('ticket_support', 'view') && can('ticket_support', 'create');
  return module === 'self' || Boolean(module && can(module, 'view'));
}
