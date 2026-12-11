import express from 'express';
import cors from 'cors';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import {
  createBatch,
  createInvoice,
  deleteInvoice,
  ensureWorkspace,
  getBatchById,
  getBatchByShareToken,
  getDashboardStats,
  listAuditLog,
  listBatches,
  listInvoices,
  updateBatchStatus,
  updateInvoice,
} from './db.js';
import { createLedgerLinkMcpServer } from './mcp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3000);

const app = express();
app.set('trust proxy', 1);

app.use(
  cors({
    origin: true,
    credentials: true,
    exposedHeaders: ['Mcp-Session-Id'],
  })
);
app.use(express.json({ limit: '2mb' }));

function getBaseUrl(req) {
  if (process.env.PUBLIC_URL) {
    return process.env.PUBLIC_URL.replace(/\/$/, '');
  }
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      map[k] = decodeURIComponent(v);
    }
  }
  return map;
}

const SESSION_SECRET = process.env.SESSION_SECRET || 'ledgerlink-demo-session-key';

function signSession(workspaceId) {
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(workspaceId).digest('hex').slice(0, 16);
  return `${workspaceId}.${sig}`;
}

function verifySession(token) {
  if (!token || !token.includes('.')) return null;
  const [ws, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(ws).digest('hex').slice(0, 16);
  if (sig === expected) return ws;
  return null;
}

function getAuthenticatedWorkspace(req) {
  const cookies = parseCookies(req);
  const ws = verifySession(cookies.ll_session);
  return ws;
}

function requireAuth(req, res, next) {
  const ws = getAuthenticatedWorkspace(req);
  if (!ws) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  req.workspaceId = ws;
  next();
}

// ---------- Health & Info ----------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'LedgerLink', ai_inside: false, version: '1.0.0' });
});

// ---------- Auth Endpoints ----------
app.get('/api/auth/session', (req, res) => {
  const wsId = getAuthenticatedWorkspace(req);
  if (!wsId) {
    return res.json({ authenticated: false });
  }
  const workspace = ensureWorkspace(wsId);
  res.json({
    authenticated: true,
    workspace: { id: workspace.id, name: workspace.name, email: workspace.demo_email },
  });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const workspace = ensureWorkspace('demo');

  if (email !== workspace.demo_email.toLowerCase() || password !== workspace.demo_password) {
    return res.status(401).json({
      error: 'Invalid credentials. Use demo@ledgerlink.app / volopay2026 to test.',
    });
  }

  const token = signSession(workspace.id);
  res.setHeader(
    'Set-Cookie',
    `ll_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`
  );
  res.json({
    ok: true,
    workspace: { id: workspace.id, name: workspace.name, email: workspace.demo_email },
  });
});

app.post('/api/auth/logout', (_req, res) => {
  res.setHeader('Set-Cookie', 'll_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

// ---------- Dashboard & CRUD API ----------
app.get('/api/dashboard', requireAuth, (req, res) => {
  const wsId = req.workspaceId;
  const workspace = ensureWorkspace(wsId);
  const { batch_id, status, search } = req.query;

  res.json({
    workspace: { id: workspace.id, name: workspace.name, email: workspace.demo_email },
    base_url: getBaseUrl(req),
    stats: getDashboardStats(wsId),
    batches: listBatches(wsId),
    invoices: listInvoices(wsId, {
      batch_id: batch_id ? String(batch_id) : undefined,
      status: status ? String(status) : undefined,
      search: search ? String(search) : undefined,
    }),
    audit_log: listAuditLog(wsId, 20),
  });
});

app.post('/api/batches', requireAuth, (req, res) => {
  const title = String(req.body?.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Batch title is required' });
  const batch = createBatch(req.workspaceId, {
    title,
    description: req.body?.description || '',
  });
  res.status(201).json({ batch });
});

app.get('/api/batches/:id', requireAuth, (req, res) => {
  const batch = getBatchById(req.workspaceId, req.params.id);
  if (!batch) return res.status(404).json({ error: 'Batch not found' });
  res.json({ batch });
});

app.post('/api/invoices', requireAuth, (req, res) => {
  const vendorName = String(req.body?.vendor_name || '').trim();
  if (!vendorName) return res.status(400).json({ error: 'Vendor name is required' });
  const invoice = createInvoice(req.workspaceId, { ...req.body, source: 'manual' }, 'Finance Team');
  res.status(201).json({ invoice });
});

app.patch('/api/invoices/:id', requireAuth, (req, res) => {
  const updated = updateInvoice(req.workspaceId, req.params.id, req.body || {}, 'Finance Team');
  if (!updated) return res.status(404).json({ error: 'Invoice not found' });
  res.json({ invoice: updated });
});

app.delete('/api/invoices/:id', requireAuth, (req, res) => {
  const ok = deleteInvoice(req.workspaceId, req.params.id, 'Finance Team');
  if (!ok) return res.status(404).json({ error: 'Invoice not found' });
  res.json({ ok: true });
});

// ---------- Public Live Shareable Approval Link API ----------
app.get('/api/share/:token', (req, res) => {
  const batch = getBatchByShareToken(req.params.token);
  if (!batch) return res.status(404).json({ error: 'Approval link not found' });
  res.json({ batch });
});

app.post('/api/share/:token/decision', (req, res) => {
  const existing = getBatchByShareToken(req.params.token);
  if (!existing) return res.status(404).json({ error: 'Approval link not found' });

  const { status, approver_name, approver_note, invoice_updates } = req.body || {};

  if (Array.isArray(invoice_updates)) {
    for (const upd of invoice_updates) {
      if (upd?.id) {
        updateInvoice(
          existing.workspace_id,
          upd.id,
          {
            status: upd.status,
            reviewer_note: upd.reviewer_note,
          },
          approver_name ? `Approver (${approver_name})` : 'External Approver'
        );
      }
    }
  }

  const updated = updateBatchStatus(
    req.params.token,
    { status, approver_name, approver_note },
    approver_name ? `Approver (${approver_name})` : 'External Approver'
  );
  res.json({ batch: updated });
});

function csvSafeCell(val) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

app.get('/api/share/:token/csv', (req, res) => {
  const batch = getBatchByShareToken(req.params.token);
  if (!batch) return res.status(404).send('Batch not found');

  const headers = [
    'Invoice ID',
    'Vendor Name',
    'Invoice Number',
    'Invoice Date',
    'Due Date',
    'Category',
    'Currency',
    'Subtotal',
    'Tax %',
    'Tax Amount',
    'Total',
    'Status',
    'Source',
    'Notes',
    'Reviewer Note',
  ];

  const rows = [headers.map(csvSafeCell).join(',')];
  for (const inv of batch.invoices) {
    rows.push(
      [
        inv.id,
        inv.vendor_name,
        inv.invoice_number,
        inv.invoice_date,
        inv.due_date,
        inv.category,
        inv.currency,
        inv.subtotal.toFixed(2),
        inv.tax_rate.toFixed(2),
        inv.tax_amount.toFixed(2),
        inv.total.toFixed(2),
        inv.status,
        inv.source,
        inv.notes,
        inv.reviewer_note,
      ]
        .map(csvSafeCell)
        .join(',')
    );
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ledgerlink-${batch.share_token}.csv"`);
  res.send(rows.join('\n'));
});

// ---------- Remote MCP Endpoint (Streamable HTTP) ----------
app.all('/mcp', async (req, res) => {
  const baseUrl = getBaseUrl(req);
  const workspaceId = String(req.query.workspace || 'demo').trim() || 'demo';

  // Friendly browser inspection response when visited directly without SSE Accept header
  if (req.method === 'GET' && !String(req.headers.accept || '').includes('text/event-stream')) {
    return res.json({
      name: 'LedgerLink MCP Server',
      transport: 'Streamable HTTP',
      endpoint: `${baseUrl}/mcp`,
      legacy_sse_endpoint: `${baseUrl}/sse`,
      workspace: workspaceId,
      ai_inside: false,
      tools: ['create_batch', 'add_invoice', 'list_batches', 'list_invoices', 'update_invoice', 'get_batch_summary'],
      how_to_connect: {
        claude_web: 'Settings -> Connectors -> Add custom connector -> Paste this /mcp URL',
        claude_desktop: `Use npx mcp-remote ${baseUrl}/mcp`,
      },
    });
  }

  try {
    const server = createLedgerLinkMcpServer({ workspaceId, baseUrl });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('MCP /mcp error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP server error' },
        id: null,
      });
    }
  }
});

// ---------- Legacy SSE MCP Support (/sse + /messages) ----------
const sseSessions = new Map();

app.get('/sse', async (req, res) => {
  const baseUrl = getBaseUrl(req);
  const workspaceId = String(req.query.workspace || 'demo').trim() || 'demo';
  const transport = new SSEServerTransport('/messages', res);
  const server = createLedgerLinkMcpServer({ workspaceId, baseUrl });

  sseSessions.set(transport.sessionId, { transport, server });
  res.on('close', () => {
    sseSessions.delete(transport.sessionId);
    server.close().catch(() => {});
  });

  await server.connect(transport);
});

app.post('/messages', async (req, res) => {
  const sessionId = String(req.query.sessionId || '');
  const entry = sseSessions.get(sessionId);
  if (!entry) {
    return res.status(404).json({ error: 'Unknown SSE sessionId' });
  }
  await entry.transport.handlePostMessage(req, res, req.body);
});

// ---------- Frontend Routes ----------
app.use(express.static(PUBLIC_DIR));

app.get('/share/:token', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'share.html'));
});

app.get('/{*splat}', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`LedgerLink running on http://localhost:${PORT} (AI inside: false)`);
});
