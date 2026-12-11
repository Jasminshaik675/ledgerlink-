# LedgerLink — Zero-AI Invoice & Expense Approval Portal (Claude MCP)

**LedgerLink** lets your customers use their own Claude subscription to parse messy PDF invoices, receipt photos, and vendor emails, then push structured line items into LedgerLink via **MCP (Model Context Protocol)**.

**Zero AI inside LedgerLink:** There are no OpenAI, Anthropic, or LLM API keys anywhere in this codebase. LedgerLink handles deterministic tax/total math, SQLite persistence, team editing, live shareable approval links, and CSV payout exports.

---

## Live Demo Credentials

- **Email:** `demo@ledgerlink.app`
- **Password:** `volopay2026`

---

## Connect to Claude (MCP)

Your remote MCP endpoint is:
`https://<your-render-domain>/mcp`

### Option A: Claude Web (`claude.ai`)
1. Go to **Settings -> Connectors -> Add custom connector**.
2. Name: `LedgerLink`
3. URL: `https://<your-render-domain>/mcp`
4. Start a new chat, enable the `LedgerLink` connector, and paste an invoice or receipt!

### Option B: Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "ledgerlink": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<your-render-domain>/mcp"]
    }
  }
}
```

### Exposed MCP Tools
- `create_batch` — Create a named approval batch and get a live share link
- `add_invoice` — Add a structured invoice/receipt with line items and tax rate
- `list_batches` — List approval batches and totals by currency
- `list_invoices` — Filter/search invoices by batch, status, or keyword
- `update_invoice` — Edit invoice fields, line items, or status
- `get_batch_summary` — Return batch breakdown and live external approval URL

---

## Deploy to Render (Free Tier)

1. Push this folder (`ledgerlink`) to a GitHub repository.
2. Open [Render Dashboard](https://dashboard.render.com) -> **New +** -> **Blueprint** (or **Web Service**).
3. Connect the repository (Render auto-detects `render.yaml` with Node 24, `npm install`, `npm start`).
4. Once live, copy your `https://<app>.onrender.com` URL and share:
   - **Live App:** `https://<app>.onrender.com`
   - **Remote MCP Link:** `https://<app>.onrender.com/mcp`
