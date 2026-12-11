import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  ALLOWED_CURRENCIES,
  ALLOWED_STATUSES,
  createBatch,
  createInvoice,
  getBatchById,
  listBatches,
  listInvoices,
  updateInvoice,
} from './db.js';

function textResult(data) {
  return {
    content: [
      {
        type: 'text',
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

export function createLedgerLinkMcpServer({ workspaceId = 'demo', baseUrl = '' } = {}) {
  const server = new McpServer({
    name: 'ledgerlink-mcp',
    version: '1.0.0',
  });

  const cleanBase = String(baseUrl || '').replace(/\/$/, '');

  server.registerTool(
    'create_batch',
    {
      title: 'Create Approval Batch',
      description:
        'Create a new invoice/expense approval batch in LedgerLink and receive a live shareable approval link.',
      inputSchema: {
        title: z.string().min(1).describe('Name of the approval batch, e.g. "December Vendor Payouts"'),
        description: z.string().optional().describe('Short summary or context for the finance approver'),
      },
    },
    async ({ title, description }) => {
      const batch = createBatch(workspaceId, { title, description });
      return textResult({
        ok: true,
        batch_id: batch.id,
        title: batch.title,
        dashboard_url: `${cleanBase}/?batch=${batch.id}`,
        share_approval_url: `${cleanBase}/share/${batch.share_token}`,
        message: 'Batch created. Add invoices to this batch_id or open the live share URL.',
      });
    }
  );

  server.registerTool(
    'add_invoice',
    {
      title: 'Add Invoice or Expense Receipt',
      description:
        'Log a structured vendor invoice or expense receipt parsed by Claude into LedgerLink. LedgerLink deterministically calculates subtotal, tax, and total, stores it live, and lets finance teams edit or approve it.',
      inputSchema: {
        vendor_name: z.string().min(1).describe('Vendor or merchant name'),
        vendor_email: z.string().optional().describe('Vendor billing email if present'),
        invoice_number: z.string().optional().describe('Invoice or receipt reference number'),
        invoice_date: z.string().optional().describe('YYYY-MM-DD date on the invoice'),
        due_date: z.string().optional().describe('YYYY-MM-DD payment due date'),
        currency: z
          .enum(ALLOWED_CURRENCIES)
          .default('INR')
          .describe('3-letter currency code (INR, USD, SGD, EUR, GBP, AUD)'),
        category: z
          .string()
          .optional()
          .describe('Expense category, e.g. "Cloud Infrastructure", "Software & SaaS", "Travel", "Contractors"'),
        line_items: z
          .array(
            z.object({
              description: z.string().describe('Item or service description'),
              qty: z.number().nonnegative().default(1).describe('Quantity'),
              unit_price: z.number().nonnegative().describe('Unit price before tax'),
            })
          )
          .min(1)
          .describe('Line items extracted from the receipt or invoice'),
        tax_rate: z
          .number()
          .min(0)
          .max(100)
          .default(0)
          .describe('Tax/GST percentage (e.g. 18 for 18% GST, 0 if tax-free or included)'),
        notes: z.string().optional().describe('Context or extraction notes for the reviewer'),
        batch_id: z.string().optional().describe('Existing batch_id to attach this invoice to'),
        batch_title: z
          .string()
          .optional()
          .describe('Optional batch title; reuses matching batch or creates a new batch automatically'),
      },
    },
    async (args) => {
      const invoice = createInvoice(workspaceId, { ...args, source: 'claude_mcp' }, 'Claude MCP');
      let shareUrl = null;
      if (invoice.batch_id) {
        const batch = getBatchById(workspaceId, invoice.batch_id);
        if (batch) shareUrl = `${cleanBase}/share/${batch.share_token}`;
      }
      return textResult({
        ok: true,
        invoice: {
          id: invoice.id,
          vendor_name: invoice.vendor_name,
          invoice_number: invoice.invoice_number,
          currency: invoice.currency,
          subtotal: invoice.subtotal,
          tax_rate: invoice.tax_rate,
          tax_amount: invoice.tax_amount,
          total: invoice.total,
          status: invoice.status,
          batch_id: invoice.batch_id,
        },
        dashboard_url: `${cleanBase}/?invoice=${invoice.id}`,
        share_approval_url: shareUrl,
      });
    }
  );

  server.registerTool(
    'list_batches',
    {
      title: 'List Approval Batches',
      description: 'List all invoice/expense approval batches, their totals by currency, and live share links.',
      inputSchema: {},
    },
    async () => {
      const batches = listBatches(workspaceId).map((b) => ({
        ...b,
        share_approval_url: `${cleanBase}/share/${b.share_token}`,
      }));
      return textResult({ batches });
    }
  );

  server.registerTool(
    'list_invoices',
    {
      title: 'List Invoices',
      description: 'List invoices in LedgerLink with optional filters by batch_id, status, or search term.',
      inputSchema: {
        batch_id: z.string().optional(),
        status: z.enum(ALLOWED_STATUSES).optional(),
        search: z.string().optional().describe('Search vendor name, invoice number, or category'),
      },
    },
    async (filters) => {
      const invoices = listInvoices(workspaceId, filters);
      return textResult({ count: invoices.length, invoices });
    }
  );

  server.registerTool(
    'update_invoice',
    {
      title: 'Update Invoice',
      description:
        'Update fields, line items, tax rate, batch assignment, or status of an existing invoice in LedgerLink.',
      inputSchema: {
        invoice_id: z.string().min(1),
        vendor_name: z.string().optional(),
        invoice_number: z.string().optional(),
        due_date: z.string().optional(),
        currency: z.enum(ALLOWED_CURRENCIES).optional(),
        category: z.string().optional(),
        line_items: z
          .array(
            z.object({
              description: z.string(),
              qty: z.number().nonnegative(),
              unit_price: z.number().nonnegative(),
            })
          )
          .optional(),
        tax_rate: z.number().min(0).max(100).optional(),
        status: z.enum(ALLOWED_STATUSES).optional(),
        notes: z.string().optional(),
        batch_id: z.string().optional(),
      },
    },
    async ({ invoice_id, ...updates }) => {
      const updated = updateInvoice(workspaceId, invoice_id, updates, 'Claude MCP');
      if (!updated) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Invoice ${invoice_id} not found.` }],
        };
      }
      return textResult({
        ok: true,
        invoice: updated,
        dashboard_url: `${cleanBase}/?invoice=${updated.id}`,
      });
    }
  );

  server.registerTool(
    'get_batch_summary',
    {
      title: 'Get Batch Summary & Share Link',
      description: 'Get full totals, category breakdown, invoices, and the live external approval link for a batch.',
      inputSchema: {
        batch_id: z.string().min(1),
      },
    },
    async ({ batch_id }) => {
      const batch = getBatchById(workspaceId, batch_id);
      if (!batch) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Batch ${batch_id} not found.` }],
        };
      }
      return textResult({
        ...batch,
        dashboard_url: `${cleanBase}/?batch=${batch.id}`,
        share_approval_url: `${cleanBase}/share/${batch.share_token}`,
      });
    }
  );

  return server;
}
