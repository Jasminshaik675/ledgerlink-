import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'ledgerlink.db');
const dbPath = process.env.DB_PATH || DEFAULT_DB_PATH;

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    demo_email TEXT NOT NULL,
    demo_password TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS batches (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    share_token TEXT UNIQUE NOT NULL,
    approver_name TEXT NOT NULL DEFAULT '',
    approver_note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    batch_id TEXT,
    vendor_name TEXT NOT NULL,
    vendor_email TEXT NOT NULL DEFAULT '',
    invoice_number TEXT NOT NULL DEFAULT '',
    invoice_date TEXT NOT NULL DEFAULT '',
    due_date TEXT NOT NULL DEFAULT '',
    currency TEXT NOT NULL DEFAULT 'INR',
    category TEXT NOT NULL DEFAULT 'Operations',
    line_items_json TEXT NOT NULL,
    subtotal REAL NOT NULL DEFAULT 0,
    tax_rate REAL NOT NULL DEFAULT 0,
    tax_amount REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    source TEXT NOT NULL DEFAULT 'claude_mcp',
    notes TEXT NOT NULL DEFAULT '',
    reviewer_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

export const ALLOWED_CURRENCIES = ['INR', 'USD', 'SGD', 'EUR', 'GBP', 'AUD'];
export const ALLOWED_STATUSES = ['pending', 'approved', 'rejected', 'paid'];
export const ALLOWED_BATCH_STATUSES = ['open', 'approved', 'changes_requested', 'settled'];

export function nowIso() {
  return new Date().toISOString();
}

export function round2(num) {
  return Math.round((Number(num || 0) + Number.EPSILON) * 100) / 100;
}

export function normalizeLineItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return [{ description: 'General Services', qty: 1, unit_price: 0 }];
  }
  return items.map((item) => ({
    description: String(item.description || 'Line item').trim() || 'Line item',
    qty: Math.max(0, Number(item.qty ?? 1) || 0),
    unit_price: round2(Math.max(0, Number(item.unit_price ?? 0) || 0)),
  }));
}

export function computeTotals(lineItems, taxRate = 0) {
  const cleanItems = normalizeLineItems(lineItems);
  const subtotal = round2(
    cleanItems.reduce((sum, item) => sum + item.qty * item.unit_price, 0)
  );
  const rate = Math.max(0, Math.min(100, Number(taxRate) || 0));
  const taxAmount = round2((subtotal * rate) / 100);
  const total = round2(subtotal + taxAmount);
  return { lineItems: cleanItems, subtotal, taxRate: round2(rate), taxAmount, total };
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function makeShareToken(title) {
  const slug = String(title || 'batch')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
  return `${slug || 'batch'}-${crypto.randomBytes(3).toString('hex')}`;
}

export function addAuditLog(workspaceId, entityType, entityId, actor, action, details = '') {
  db.prepare(`
    INSERT INTO audit_log (workspace_id, entity_type, entity_id, actor, action, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(workspaceId, entityType, entityId, actor, action, details, nowIso());
}

export function ensureWorkspace(workspaceId = 'demo') {
  const existing = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId);
  if (existing) return existing;
  const created = nowIso();
  db.prepare(`
    INSERT INTO workspaces (id, name, demo_email, demo_password, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    workspaceId,
    workspaceId === 'demo' ? 'Acme APAC Ops' : `Workspace ${workspaceId}`,
    'demo@ledgerlink.app',
    'volopay2026',
    created
  );
  return db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId);
}

function seedDemoData() {
  ensureWorkspace('demo');
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM batches WHERE workspace_id = ?').get('demo');
  if (countRow.cnt > 0) return;

  const t = nowIso();
  const batchId = 'batch_dec_ops';
  db.prepare(`
    INSERT INTO batches (id, workspace_id, title, description, share_token, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    batchId,
    'demo',
    'December Vendor & SaaS Payouts',
    'Monthly cloud infrastructure, design tooling, and office logistics invoices extracted via Claude MCP.',
    'dec-vendor-ops-demo',
    'open',
    t,
    t
  );

  const seedInvoices = [
    {
      id: 'inv_aws_01',
      vendor_name: 'Amazon Web Services India',
      vendor_email: 'billing@aws.amazon.com',
      invoice_number: 'AWS-IN-2026-8841',
      invoice_date: '2026-12-02',
      due_date: '2026-12-18',
      currency: 'INR',
      category: 'Cloud Infrastructure',
      line_items: [
        { description: 'EC2 Production Cluster (ap-south-1)', qty: 1, unit_price: 28500 },
        { description: 'RDS Managed PostgreSQL & Backups', qty: 1, unit_price: 11500 },
      ],
      tax_rate: 18,
      status: 'approved',
      source: 'claude_mcp',
      notes: 'Parsed from December AWS tax invoice PDF in Claude.',
      reviewer_note: 'Verified against November baseline (+3%). Ready for payout.',
    },
    {
      id: 'inv_figma_02',
      vendor_name: 'Figma Inc.',
      vendor_email: 'invoices@figma.com',
      invoice_number: 'FIG-99204',
      invoice_date: '2026-12-05',
      due_date: '2026-12-20',
      currency: 'USD',
      category: 'Software & SaaS',
      line_items: [
        { description: 'Figma Organization Seats', qty: 6, unit_price: 45 },
        { description: 'FigJam Seats', qty: 4, unit_price: 5 },
      ],
      tax_rate: 0,
      status: 'pending',
      source: 'claude_mcp',
      notes: 'Extracted from email receipt forwarded to Claude.',
      reviewer_note: '',
    },
    {
      id: 'inv_bluedart_03',
      vendor_name: 'Blue Dart Express Ltd.',
      vendor_email: 'corp.billing@bluedart.com',
      invoice_number: 'BD-BLR-44190',
      invoice_date: '2026-12-08',
      due_date: '2026-12-15',
      currency: 'INR',
      category: 'Logistics & Travel',
      line_items: [
        { description: 'Hardware & Welcome Kits Dispatch (BLR -> HYD)', qty: 12, unit_price: 450 },
        { description: 'Priority Express Surcharge', qty: 1, unit_price: 850 },
      ],
      tax_rate: 18,
      status: 'pending',
      source: 'claude_mcp',
      notes: 'Photo of courier manifest parsed by Claude.',
      reviewer_note: '',
    },
  ];

  const insertInv = db.prepare(`
    INSERT INTO invoices (
      id, workspace_id, batch_id, vendor_name, vendor_email, invoice_number,
      invoice_date, due_date, currency, category, line_items_json,
      subtotal, tax_rate, tax_amount, total, status, source, notes, reviewer_note,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const inv of seedInvoices) {
    const calc = computeTotals(inv.line_items, inv.tax_rate);
    insertInv.run(
      inv.id,
      'demo',
      batchId,
      inv.vendor_name,
      inv.vendor_email,
      inv.invoice_number,
      inv.invoice_date,
      inv.due_date,
      inv.currency,
      inv.category,
      JSON.stringify(calc.lineItems),
      calc.subtotal,
      calc.taxRate,
      calc.taxAmount,
      calc.total,
      inv.status,
      inv.source,
      inv.notes,
      inv.reviewer_note,
      t,
      t
    );
  }

  addAuditLog('demo', 'batch', batchId, 'Claude MCP', 'batch_created', 'Created batch "December Vendor & SaaS Payouts"');
  addAuditLog('demo', 'invoice', 'inv_aws_01', 'Finance Team', 'status_changed', 'Approved AWS India invoice (INR 47,200.00)');
}

seedDemoData();

function formatInvoiceRow(row) {
  if (!row) return null;
  let lineItems = [];
  try {
    lineItems = JSON.parse(row.line_items_json);
  } catch {
    lineItems = [];
  }
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    batch_id: row.batch_id,
    vendor_name: row.vendor_name,
    vendor_email: row.vendor_email,
    invoice_number: row.invoice_number,
    invoice_date: row.invoice_date,
    due_date: row.due_date,
    currency: row.currency,
    category: row.category,
    line_items: lineItems,
    subtotal: row.subtotal,
    tax_rate: row.tax_rate,
    tax_amount: row.tax_amount,
    total: row.total,
    status: row.status,
    source: row.source,
    notes: row.notes,
    reviewer_note: row.reviewer_note,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function listBatches(workspaceId = 'demo') {
  ensureWorkspace(workspaceId);
  const batches = db.prepare(`
    SELECT * FROM batches WHERE workspace_id = ? ORDER BY created_at DESC
  `).all(workspaceId);

  const invoices = db.prepare(`
    SELECT batch_id, currency, status, total FROM invoices WHERE workspace_id = ?
  `).all(workspaceId);

  return batches.map((b) => {
    const batchInvs = invoices.filter((i) => i.batch_id === b.id);
    const totalsByCurrency = {};
    const statusCounts = { pending: 0, approved: 0, rejected: 0, paid: 0 };
    for (const inv of batchInvs) {
      totalsByCurrency[inv.currency] = round2((totalsByCurrency[inv.currency] || 0) + inv.total);
      statusCounts[inv.status] = (statusCounts[inv.status] || 0) + 1;
    }
    return {
      ...b,
      invoice_count: batchInvs.length,
      totals_by_currency: totalsByCurrency,
      status_counts: statusCounts,
    };
  });
}

export function createBatch(workspaceId = 'demo', { title, description = '' }) {
  ensureWorkspace(workspaceId);
  const id = makeId('batch');
  const shareToken = makeShareToken(title);
  const t = nowIso();
  db.prepare(`
    INSERT INTO batches (id, workspace_id, title, description, share_token, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'open', ?, ?)
  `).run(id, workspaceId, String(title).trim(), String(description || '').trim(), shareToken, t, t);

  addAuditLog(workspaceId, 'batch', id, 'Claude MCP', 'batch_created', `Created batch "${title}"`);
  return getBatchById(workspaceId, id);
}

export function getBatchById(workspaceId, batchId) {
  const row = db.prepare('SELECT * FROM batches WHERE workspace_id = ? AND id = ?').get(workspaceId, batchId);
  if (!row) return null;
  const invoices = listInvoices(workspaceId, { batch_id: batchId });
  return buildBatchWithSummary(row, invoices);
}

export function getBatchByShareToken(shareToken) {
  const row = db.prepare('SELECT * FROM batches WHERE share_token = ?').get(shareToken);
  if (!row) return null;
  const invoices = listInvoices(row.workspace_id, { batch_id: row.id });
  const workspace = ensureWorkspace(row.workspace_id);
  return {
    ...buildBatchWithSummary(row, invoices),
    workspace_name: workspace.name,
  };
}

function buildBatchWithSummary(batchRow, invoices) {
  const totalsByCurrency = {};
  const byCategory = {};
  const statusCounts = { pending: 0, approved: 0, rejected: 0, paid: 0 };

  for (const inv of invoices) {
    totalsByCurrency[inv.currency] = round2((totalsByCurrency[inv.currency] || 0) + inv.total);
    const catKey = `${inv.category} (${inv.currency})`;
    byCategory[catKey] = round2((byCategory[catKey] || 0) + inv.total);
    statusCounts[inv.status] = (statusCounts[inv.status] || 0) + 1;
  }

  return {
    ...batchRow,
    invoice_count: invoices.length,
    totals_by_currency: totalsByCurrency,
    totals_by_category: byCategory,
    status_counts: statusCounts,
    invoices,
  };
}

export function updateBatchStatus(shareToken, { status, approver_name = '', approver_note = '' }, actor = 'External Approver') {
  const row = db.prepare('SELECT * FROM batches WHERE share_token = ?').get(shareToken);
  if (!row) return null;
  const nextStatus = ALLOWED_BATCH_STATUSES.includes(status) ? status : row.status;
  const t = nowIso();
  db.prepare(`
    UPDATE batches
    SET status = ?, approver_name = ?, approver_note = ?, updated_at = ?
    WHERE id = ?
  `).run(
    nextStatus,
    approver_name !== undefined ? String(approver_name).trim() : row.approver_name,
    approver_note !== undefined ? String(approver_note).trim() : row.approver_note,
    t,
    row.id
  );

  // If external approver approves the whole batch, optionally approve pending invoices too
  if (nextStatus === 'approved') {
    db.prepare(`
      UPDATE invoices SET status = 'approved', updated_at = ?
      WHERE batch_id = ? AND status = 'pending'
    `).run(t, row.id);
  }

  addAuditLog(
    row.workspace_id,
    'batch',
    row.id,
    actor,
    `batch_${nextStatus}`,
    approver_note ? `${approver_name || actor}: ${approver_note}` : `Marked batch ${nextStatus}`
  );
  return getBatchByShareToken(shareToken);
}

export function listInvoices(workspaceId = 'demo', filters = {}) {
  ensureWorkspace(workspaceId);
  let sql = 'SELECT * FROM invoices WHERE workspace_id = ?';
  const params = [workspaceId];

  if (filters.batch_id) {
    sql += ' AND batch_id = ?';
    params.push(filters.batch_id);
  }
  if (filters.status && ALLOWED_STATUSES.includes(filters.status)) {
    sql += ' AND status = ?';
    params.push(filters.status);
  }
  if (filters.search) {
    sql += ' AND (LOWER(vendor_name) LIKE ? OR LOWER(invoice_number) LIKE ? OR LOWER(category) LIKE ?)';
    const q = `%${String(filters.search).toLowerCase()}%`;
    params.push(q, q, q);
  }
  sql += ' ORDER BY created_at DESC';
  const rows = db.prepare(sql).all(...params);
  return rows.map(formatInvoiceRow);
}

export function getInvoiceById(workspaceId, invoiceId) {
  const row = db.prepare('SELECT * FROM invoices WHERE workspace_id = ? AND id = ?').get(workspaceId, invoiceId);
  return formatInvoiceRow(row);
}

export function createInvoice(workspaceId = 'demo', payload, actor = 'Claude MCP') {
  ensureWorkspace(workspaceId);
  const id = makeId('inv');
  const t = nowIso();
  const currency = ALLOWED_CURRENCIES.includes(String(payload.currency || '').toUpperCase())
    ? String(payload.currency).toUpperCase()
    : 'INR';
  const status = ALLOWED_STATUSES.includes(payload.status) ? payload.status : 'pending';
  const calc = computeTotals(payload.line_items, payload.tax_rate ?? 0);

  let batchId = payload.batch_id || null;
  if (batchId) {
    const batchExists = db.prepare('SELECT id FROM batches WHERE id = ? AND workspace_id = ?').get(batchId, workspaceId);
    if (!batchExists) batchId = null;
  }
  if (!batchId && payload.batch_title) {
    const existingBatch = db.prepare('SELECT id FROM batches WHERE workspace_id = ? AND LOWER(title) = ?')
      .get(workspaceId, String(payload.batch_title).trim().toLowerCase());
    if (existingBatch) {
      batchId = existingBatch.id;
    } else {
      const createdBatch = createBatch(workspaceId, { title: payload.batch_title });
      batchId = createdBatch.id;
    }
  }

  db.prepare(`
    INSERT INTO invoices (
      id, workspace_id, batch_id, vendor_name, vendor_email, invoice_number,
      invoice_date, due_date, currency, category, line_items_json,
      subtotal, tax_rate, tax_amount, total, status, source, notes, reviewer_note,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    workspaceId,
    batchId,
    String(payload.vendor_name || 'Unnamed Vendor').trim(),
    String(payload.vendor_email || '').trim(),
    String(payload.invoice_number || '').trim(),
    String(payload.invoice_date || t.slice(0, 10)).trim(),
    String(payload.due_date || '').trim(),
    currency,
    String(payload.category || 'Operations').trim(),
    JSON.stringify(calc.lineItems),
    calc.subtotal,
    calc.taxRate,
    calc.taxAmount,
    calc.total,
    status,
    payload.source || (actor === 'Claude MCP' ? 'claude_mcp' : 'manual'),
    String(payload.notes || '').trim(),
    String(payload.reviewer_note || '').trim(),
    t,
    t
  );

  addAuditLog(
    workspaceId,
    'invoice',
    id,
    actor,
    'invoice_created',
    `Added ${payload.vendor_name} (${currency} ${calc.total.toFixed(2)})`
  );

  return getInvoiceById(workspaceId, id);
}

export function updateInvoice(workspaceId, invoiceId, updates, actor = 'Finance Team') {
  const existing = getInvoiceById(workspaceId, invoiceId);
  if (!existing) return null;

  const lineItems = updates.line_items !== undefined ? updates.line_items : existing.line_items;
  const taxRate = updates.tax_rate !== undefined ? updates.tax_rate : existing.tax_rate;
  const calc = computeTotals(lineItems, taxRate);

  const currency = updates.currency && ALLOWED_CURRENCIES.includes(String(updates.currency).toUpperCase())
    ? String(updates.currency).toUpperCase()
    : existing.currency;
  const status = updates.status && ALLOWED_STATUSES.includes(updates.status)
    ? updates.status
    : existing.status;

  let batchId = existing.batch_id;
  if (updates.batch_id !== undefined) {
    if (updates.batch_id === null || updates.batch_id === '') {
      batchId = null;
    } else {
      const b = db.prepare('SELECT id FROM batches WHERE id = ? AND workspace_id = ?').get(updates.batch_id, workspaceId);
      if (b) batchId = b.id;
    }
  }

  const t = nowIso();
  db.prepare(`
    UPDATE invoices SET
      batch_id = ?,
      vendor_name = ?,
      vendor_email = ?,
      invoice_number = ?,
      invoice_date = ?,
      due_date = ?,
      currency = ?,
      category = ?,
      line_items_json = ?,
      subtotal = ?,
      tax_rate = ?,
      tax_amount = ?,
      total = ?,
      status = ?,
      notes = ?,
      reviewer_note = ?,
      updated_at = ?
    WHERE id = ? AND workspace_id = ?
  `).run(
    batchId,
    updates.vendor_name !== undefined ? String(updates.vendor_name).trim() : existing.vendor_name,
    updates.vendor_email !== undefined ? String(updates.vendor_email).trim() : existing.vendor_email,
    updates.invoice_number !== undefined ? String(updates.invoice_number).trim() : existing.invoice_number,
    updates.invoice_date !== undefined ? String(updates.invoice_date).trim() : existing.invoice_date,
    updates.due_date !== undefined ? String(updates.due_date).trim() : existing.due_date,
    currency,
    updates.category !== undefined ? String(updates.category).trim() : existing.category,
    JSON.stringify(calc.lineItems),
    calc.subtotal,
    calc.taxRate,
    calc.taxAmount,
    calc.total,
    status,
    updates.notes !== undefined ? String(updates.notes).trim() : existing.notes,
    updates.reviewer_note !== undefined ? String(updates.reviewer_note).trim() : existing.reviewer_note,
    t,
    invoiceId,
    workspaceId
  );

  const changes = [];
  if (status !== existing.status) changes.push(`status: ${existing.status} -> ${status}`);
  if (calc.total !== existing.total) changes.push(`total: ${existing.total} -> ${calc.total}`);
  addAuditLog(
    workspaceId,
    'invoice',
    invoiceId,
    actor,
    'invoice_updated',
    changes.length ? changes.join(', ') : `Edited ${updates.vendor_name || existing.vendor_name}`
  );

  return getInvoiceById(workspaceId, invoiceId);
}

export function deleteInvoice(workspaceId, invoiceId, actor = 'Finance Team') {
  const existing = getInvoiceById(workspaceId, invoiceId);
  if (!existing) return false;
  db.prepare('DELETE FROM invoices WHERE id = ? AND workspace_id = ?').run(invoiceId, workspaceId);
  addAuditLog(workspaceId, 'invoice', invoiceId, actor, 'invoice_deleted', `Removed ${existing.vendor_name}`);
  return true;
}

export function listAuditLog(workspaceId = 'demo', limit = 25) {
  return db.prepare(`
    SELECT * FROM audit_log WHERE workspace_id = ? ORDER BY id DESC LIMIT ?
  `).all(workspaceId, limit);
}

export function getDashboardStats(workspaceId = 'demo') {
  const invoices = listInvoices(workspaceId);
  const batches = listBatches(workspaceId);
  const stats = {
    total_invoices: invoices.length,
    total_batches: batches.length,
    by_status: { pending: {}, approved: {}, rejected: {}, paid: {} },
    counts: { pending: 0, approved: 0, rejected: 0, paid: 0 },
  };
  for (const inv of invoices) {
    stats.counts[inv.status] = (stats.counts[inv.status] || 0) + 1;
    const bucket = stats.by_status[inv.status] || (stats.by_status[inv.status] = {});
    bucket[inv.currency] = round2((bucket[inv.currency] || 0) + inv.total);
  }
  return stats;
}
