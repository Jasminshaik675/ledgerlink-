# LedgerLink

LedgerLink is an invoice and expense approval portal built for teams that already use Claude. Instead of paying for AI API calls inside the app, the user sends messy receipts, PDFs, or vendor emails to Claude, and Claude logs structured line items into LedgerLink over MCP (Model Context Protocol).

Once an entry lands in LedgerLink, anyone on the finance team can inspect and edit it, recalculate GST/taxes deterministically, and publish a shareable approval link for a co-founder or accountant to sign off and export as CSV—even after the Claude chat ends.

There are no OpenAI, Anthropic, or other LLM keys or SDKs anywhere in this repository (`GET /api/health` reports `ai_inside: false`).

## Live Links

- **Live App:** https://ledgerlink-fzqt.onrender.com
- **Test Login:** `demo@ledgerlink.app` / `volopay2026` *(also pre-fillable with one click on the sign-in screen)*
- **Sample Public Approval Link (no login required):** https://ledgerlink-fzqt.onrender.com/share/dec-vendor-ops-demo
- **Remote MCP Endpoint:** `https://ledgerlink-fzqt.onrender.com/mcp`

## Connecting to Claude

### Claude Web (`claude.ai` — Pro / Max / Team)
1. Open **Settings -> Connectors -> Add custom connector**.
2. Set the name to `LedgerLink` and the URL to `https://ledgerlink-fzqt.onrender.com/mcp`.
3. Enable `LedgerLink` in a new chat and paste an invoice or receipt.

### Claude Desktop (Free & Paid Plans)
Add the following block to `claude_desktop_config.json` and restart Claude Desktop:

```json
{
  "mcpServers": {
    "ledgerlink": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://ledgerlink-fzqt.onrender.com/mcp"]
    }
  }
}
```

On Windows, if `npx` is blocked or slow to start inside Claude Desktop, point directly to the included Node bridge (`src/stdio-bridge.js`):

```json
{
  "mcpServers": {
    "ledgerlink": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "C:\\path\\to\\ledgerlink\\src\\stdio-bridge.js",
        "https://ledgerlink-fzqt.onrender.com/mcp"
      ]
    }
  }
}
```

## Available MCP Tools

- `create_batch` — Creates a named approval batch and returns a live share URL.
- `add_invoice` — Logs a parsed invoice with line items and tax rate, then computes subtotal, tax, and total.
- `list_batches` — Lists all batches along with multi-currency totals.
- `list_invoices` — Filters invoices by batch, status, or search text.
- `update_invoice` — Updates invoice fields, line items, tax rate, or approval status.
- `get_batch_summary` — Returns a batch breakdown and its external approval link.

## Architecture

- **Backend:** Node.js 24, Express 5, `@modelcontextprotocol/sdk` (Streamable HTTP at `/mcp` and SSE fallback at `/sse`).
- **Storage:** Built-in `node:sqlite` (`DatabaseSync`) with automatic demo workspace seeding on startup.
- **Frontend:** Vanilla HTML, CSS, and ES modules in `public/` with live polling and CSV payout export.

## Running Locally

```bash
npm install
npm start
```

The app starts on `http://localhost:3000`.
