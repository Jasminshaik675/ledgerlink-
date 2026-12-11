const CURRENCY_SYMBOLS = {
  INR: '₹',
  USD: '$',
  SGD: 'S$',
  EUR: '€',
  GBP: '£',
  AUD: 'A$',
};

const state = {
  authenticated: false,
  workspace: null,
  baseUrl: window.location.origin,
  stats: null,
  batches: [],
  invoices: [],
  auditLog: [],
  selectedBatchId: '',
  selectedStatus: '',
  search: '',
  pollTimer: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(amount, currency = 'INR') {
  const sym = CURRENCY_SYMBOLS[currency] || `${currency} `;
  return `${sym}${Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatMultiCurrency(map = {}) {
  const entries = Object.entries(map).filter(([, val]) => Number(val) > 0);
  if (!entries.length) return '₹0.00';
  return entries.map(([cur, val]) => formatMoney(val, cur)).join(' · ');
}

function statusPill(status) {
  const labels = {
    pending: ['Pending Review', 'pill-amber'],
    approved: ['Approved', 'pill-green'],
    paid: ['Paid', 'pill-blue'],
    rejected: ['Rejected', 'pill-red'],
    open: ['Open', 'pill-amber'],
    changes_requested: ['Changes Requested', 'pill-red'],
    settled: ['Settled', 'pill-blue'],
  };
  const [label, cls] = labels[status] || [status, 'pill-slate'];
  return `<span class="pill ${cls}">${escapeHtml(label)}</span>`;
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}

// Fallback for <dialog closedby="any"> on browsers without native support
function installDialogLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

async function checkSession() {
  const data = await api('/api/auth/session');
  if (data.authenticated) {
    state.authenticated = true;
    state.workspace = data.workspace;
    $('loginView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    $('workspaceBadge').textContent = data.workspace.name;
    await loadDashboard();
    startPolling();
    handleDeepLinks();
  } else {
    state.authenticated = false;
    stopPolling();
    $('appView').classList.add('hidden');
    $('loginView').classList.remove('hidden');
  }
}

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(() => {
    const anyDialogOpen = document.querySelector('dialog[open]');
    if (!anyDialogOpen && state.authenticated) {
      loadDashboard().catch(() => {});
    }
  }, 4000);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

async function loadDashboard() {
  const params = new URLSearchParams();
  if (state.selectedBatchId) params.set('batch_id', state.selectedBatchId);
  if (state.selectedStatus) params.set('status', state.selectedStatus);
  if (state.search.trim()) params.set('search', state.search.trim());

  const data = await api(`/api/dashboard?${params.toString()}`);
  state.baseUrl = data.base_url || window.location.origin;
  state.stats = data.stats;
  state.batches = data.batches;
  state.invoices = data.invoices;
  state.auditLog = data.audit_log;

  renderKpis();
  renderBatches();
  renderInvoices();
  renderAuditLog();
}

function renderKpis() {
  const s = state.stats;
  if (!s) return;
  $('kpiGrid').innerHTML = `
    <div class="card kpi-card">
      <div class="kpi-label">Pending Review</div>
      <div class="kpi-value tabular">${escapeHtml(formatMultiCurrency(s.by_status.pending))}</div>
      <div class="kpi-sub">${s.counts.pending} invoice(s) awaiting review</div>
    </div>
    <div class="card kpi-card">
      <div class="kpi-label">Approved for Payout</div>
      <div class="kpi-value tabular" style="color: var(--success);">${escapeHtml(formatMultiCurrency(s.by_status.approved))}</div>
      <div class="kpi-sub">${s.counts.approved} invoice(s) approved</div>
    </div>
    <div class="card kpi-card">
      <div class="kpi-label">Paid / Settled</div>
      <div class="kpi-value tabular" style="color: var(--info);">${escapeHtml(formatMultiCurrency(s.by_status.paid))}</div>
      <div class="kpi-sub">${s.counts.paid} invoice(s) settled</div>
    </div>
    <div class="card kpi-card">
      <div class="kpi-label">Approval Batches</div>
      <div class="kpi-value tabular">${s.total_batches}</div>
      <div class="kpi-sub">${s.total_invoices} total tracked invoices</div>
    </div>
  `;
}

function renderBatches() {
  $('clearBatchFilterBtn').classList.toggle('hidden', !state.selectedBatchId);

  if (!state.batches.length) {
    $('batchesGrid').innerHTML = `<div class="card" style="padding: 18px; color: var(--text-muted);">No batches yet. Create one or ask Claude to create a batch via MCP.</div>`;
    return;
  }

  $('batchesGrid').innerHTML = state.batches
    .map((b) => {
      const shareUrl = `${state.baseUrl}/share/${b.share_token}`;
      const isSelected = state.selectedBatchId === b.id;
      return `
        <div class="card batch-card ${isSelected ? 'active' : ''}" data-batch-id="${escapeHtml(b.id)}">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
            <div class="batch-title">${escapeHtml(b.title)}</div>
            ${statusPill(b.status)}
          </div>
          <div class="batch-meta">
            ${b.invoice_count} invoice(s) · <strong class="tabular">${escapeHtml(formatMultiCurrency(b.totals_by_currency))}</strong>
          </div>
          <div class="batch-footer">
            <button type="button" class="btn btn-secondary btn-sm copy-share-btn" data-url="${escapeHtml(shareUrl)}">Copy Share Link</button>
            <a class="btn btn-primary btn-sm open-share-link" href="/share/${encodeURIComponent(b.share_token)}" target="_blank" rel="noopener">Open Live Link ↗</a>
          </div>
        </div>
      `;
    })
    .join('');

  for (const card of $('batchesGrid').querySelectorAll('.batch-card')) {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button, a')) return;
      const id = card.dataset.batchId;
      state.selectedBatchId = state.selectedBatchId === id ? '' : id;
      loadDashboard();
    });
  }

  for (const btn of $('batchesGrid').querySelectorAll('.copy-share-btn')) {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await navigator.clipboard.writeText(btn.dataset.url);
      showToast('Live shareable approval link copied!');
    });
  }
}

function renderInvoices() {
  const tbody = $('invoicesBody');
  if (!state.invoices.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align:center; padding: 34px 16px; color: var(--text-soft);">
          No matching invoices. Paste a receipt into Claude via MCP or click <strong>+ Add Invoice</strong>.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = state.invoices
    .map((inv) => {
      const sourceBadge =
        inv.source === 'claude_mcp'
          ? '<span class="pill pill-indigo">⚡ Claude MCP</span>'
          : '<span class="pill pill-slate">Manual</span>';
      const quickApprove =
        inv.status === 'pending'
          ? `<button type="button" class="btn btn-success btn-sm quick-approve-btn" data-id="${escapeHtml(inv.id)}">Approve</button>`
          : '';
      return `
        <tr>
          <td>
            <div style="font-weight: 600;">${escapeHtml(inv.vendor_name)}</div>
            <div style="font-size: 12px; color: var(--text-soft);">${escapeHtml(inv.invoice_number || 'No invoice #')} · ${inv.line_items.length} item(s)</div>
          </td>
          <td>${sourceBadge}</td>
          <td>
            <div>${escapeHtml(inv.category)}</div>
            <div style="font-size: 12px; color: var(--text-soft);">Due: ${escapeHtml(inv.due_date || '—')}</div>
          </td>
          <td class="tabular">
            <div style="font-weight: 700;">${escapeHtml(formatMoney(inv.total, inv.currency))}</div>
            <div style="font-size: 11.5px; color: var(--text-soft);">Tax ${inv.tax_rate}% (${escapeHtml(formatMoney(inv.tax_amount, inv.currency))})</div>
          </td>
          <td>${statusPill(inv.status)}</td>
          <td style="text-align: right; white-space: nowrap;">
            <div class="actions-row" style="justify-content: flex-end;">
              ${quickApprove}
              <button type="button" class="btn btn-secondary btn-sm edit-inv-btn" data-id="${escapeHtml(inv.id)}">Edit</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  for (const btn of tbody.querySelectorAll('.edit-inv-btn')) {
    btn.addEventListener('click', () => {
      const inv = state.invoices.find((i) => i.id === btn.dataset.id);
      if (inv) openInvoiceDialog(inv);
    });
  }

  for (const btn of tbody.querySelectorAll('.quick-approve-btn')) {
    btn.addEventListener('click', async () => {
      await api(`/api/invoices/${encodeURIComponent(btn.dataset.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'approved' }),
      });
      showToast('Invoice approved!');
      await loadDashboard();
    });
  }
}

function renderAuditLog() {
  if (!state.auditLog.length) {
    $('auditList').innerHTML = '<div style="font-size:12.5px; color:var(--text-soft);">No activity yet.</div>';
    return;
  }
  $('auditList').innerHTML = state.auditLog
    .slice(0, 10)
    .map((item) => {
      const time = new Date(item.created_at).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      return `
        <div class="audit-item">
          <div class="audit-actor">${escapeHtml(item.actor)}</div>
          <div style="color: var(--text-muted);">${escapeHtml(item.details || item.action)}</div>
          <div class="audit-time">${escapeHtml(time)}</div>
        </div>
      `;
    })
    .join('');
}

// ---------- Invoice Modal Logic ----------
let editingLineItems = [];

function populateBatchSelect(selectedId = '') {
  const opts = ['<option value="">No Batch (Standalone)</option>'].concat(
    state.batches.map(
      (b) => `<option value="${escapeHtml(b.id)}" ${b.id === selectedId ? 'selected' : ''}>${escapeHtml(b.title)}</option>`
    )
  );
  $('fBatchId').innerHTML = opts.join('');
}

function renderLineItemRows() {
  const container = $('lineItemsContainer');
  container.innerHTML = editingLineItems
    .map((item, idx) => {
      const rowTotal = (Number(item.qty || 0) * Number(item.unit_price || 0)).toFixed(2);
      return `
        <div class="line-item-row" data-idx="${idx}">
          <input class="li-desc" value="${escapeHtml(item.description)}" placeholder="Item description" aria-label="Item description" required />
          <input class="li-qty" type="number" min="0" step="1" value="${escapeHtml(item.qty)}" aria-label="Quantity" />
          <input class="li-price" type="number" min="0" step="0.01" value="${escapeHtml(item.unit_price)}" aria-label="Unit price" />
          <div class="line-item-total tabular" style="text-align:right; font-weight:600; font-size:13px;">${rowTotal}</div>
          <button type="button" class="btn btn-danger-outline btn-sm li-remove" title="Remove item" aria-label="Remove item">×</button>
        </div>
      `;
    })
    .join('');

  for (const row of container.querySelectorAll('.line-item-row')) {
    const idx = Number(row.dataset.idx);
    row.querySelector('.li-desc').addEventListener('input', (e) => {
      editingLineItems[idx].description = e.target.value;
    });
    row.querySelector('.li-qty').addEventListener('input', (e) => {
      editingLineItems[idx].qty = Number(e.target.value || 0);
      updatePreviewTotals();
      row.querySelector('.line-item-total').textContent = (
        editingLineItems[idx].qty * editingLineItems[idx].unit_price
      ).toFixed(2);
    });
    row.querySelector('.li-price').addEventListener('input', (e) => {
      editingLineItems[idx].unit_price = Number(e.target.value || 0);
      updatePreviewTotals();
      row.querySelector('.line-item-total').textContent = (
        editingLineItems[idx].qty * editingLineItems[idx].unit_price
      ).toFixed(2);
    });
    row.querySelector('.li-remove').addEventListener('click', () => {
      if (editingLineItems.length <= 1) return;
      editingLineItems.splice(idx, 1);
      renderLineItemRows();
      updatePreviewTotals();
    });
  }
  updatePreviewTotals();
}

function updatePreviewTotals() {
  const cur = $('fCurrency').value || 'INR';
  const rate = Math.max(0, Math.min(100, Number($('fTaxRate').value || 0)));
  const sub = editingLineItems.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0);
  const tax = (sub * rate) / 100;
  const tot = sub + tax;
  $('previewSubtotal').textContent = formatMoney(sub, cur);
  $('previewTax').textContent = formatMoney(tax, cur);
  $('previewTotal').textContent = formatMoney(tot, cur);
}

function openInvoiceDialog(inv = null) {
  const isNew = !inv;
  $('invoiceDialogTitle').textContent = isNew ? 'Add Invoice Manually' : `Edit Invoice — ${inv.vendor_name}`;
  $('editInvoiceId').value = isNew ? '' : inv.id;
  $('fVendorName').value = isNew ? '' : inv.vendor_name;
  $('fVendorEmail').value = isNew ? '' : inv.vendor_email;
  $('fInvoiceNumber').value = isNew ? '' : inv.invoice_number;
  $('fInvoiceDate').value = isNew ? new Date().toISOString().slice(0, 10) : inv.invoice_date;
  $('fDueDate').value = isNew ? '' : inv.due_date;
  $('fCurrency').value = isNew ? 'INR' : inv.currency;
  $('fCategory').value = isNew ? 'Operations' : inv.category;
  $('fTaxRate').value = isNew ? 18 : inv.tax_rate;
  $('fStatus').value = isNew ? 'pending' : inv.status;
  $('fNotes').value = isNew ? '' : inv.notes;
  $('fReviewerNote').value = isNew ? '' : inv.reviewer_note;

  populateBatchSelect(isNew ? state.selectedBatchId || (state.batches[0]?.id || '') : inv.batch_id || '');
  editingLineItems = isNew
    ? [{ description: 'Service / Item', qty: 1, unit_price: 0 }]
    : inv.line_items.map((x) => ({ ...x }));

  $('deleteInvoiceBtn').classList.toggle('hidden', isNew);
  renderLineItemRows();
  $('invoiceDialog').showModal();
  $('fVendorName').focus();
}

function handleDeepLinks() {
  const params = new URLSearchParams(window.location.search);
  const batchParam = params.get('batch');
  const invParam = params.get('invoice');
  if (batchParam) {
    state.selectedBatchId = batchParam;
    loadDashboard();
  }
  if (invParam) {
    const found = state.invoices.find((i) => i.id === invParam);
    if (found) openInvoiceDialog(found);
  }
}

// ---------- Event Bindings ----------
$('fillDemoBtn').addEventListener('click', () => {
  $('loginEmail').value = 'demo@ledgerlink.app';
  $('loginPassword').value = 'volopay2026';
  $('loginForm').requestSubmit();
});

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginError').classList.add('hidden');
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: $('loginEmail').value,
        password: $('loginPassword').value,
      }),
    });
    await checkSession();
  } catch (err) {
    $('loginError').textContent = err.message;
    $('loginError').classList.remove('hidden');
  }
});

$('logoutBtn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' });
  await checkSession();
});

$('clearBatchFilterBtn').addEventListener('click', () => {
  state.selectedBatchId = '';
  loadDashboard();
});

for (const tab of $('statusTabs').querySelectorAll('.tab-btn')) {
  tab.addEventListener('click', () => {
    for (const t of $('statusTabs').querySelectorAll('.tab-btn')) t.classList.remove('active');
    tab.classList.add('active');
    state.selectedStatus = tab.dataset.status || '';
    loadDashboard();
  });
}

let searchDebounce = null;
$('searchInput').addEventListener('input', (e) => {
  state.search = e.target.value;
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => loadDashboard(), 200);
});

$('openNewInvoiceBtn').addEventListener('click', () => openInvoiceDialog(null));
$('closeInvoiceDialogBtn').addEventListener('click', () => $('invoiceDialog').close());
$('cancelInvoiceDialogBtn').addEventListener('click', () => $('invoiceDialog').close());
$('addLineItemBtn').addEventListener('click', () => {
  editingLineItems.push({ description: '', qty: 1, unit_price: 0 });
  renderLineItemRows();
});
$('fCurrency').addEventListener('change', updatePreviewTotals);
$('fTaxRate').addEventListener('input', updatePreviewTotals);

$('invoiceForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('editInvoiceId').value;
  const payload = {
    vendor_name: $('fVendorName').value,
    vendor_email: $('fVendorEmail').value,
    invoice_number: $('fInvoiceNumber').value,
    batch_id: $('fBatchId').value || null,
    invoice_date: $('fInvoiceDate').value,
    due_date: $('fDueDate').value,
    currency: $('fCurrency').value,
    category: $('fCategory').value,
    tax_rate: Number($('fTaxRate').value || 0),
    status: $('fStatus').value,
    notes: $('fNotes').value,
    reviewer_note: $('fReviewerNote').value,
    line_items: editingLineItems,
  };

  if (id) {
    await api(`/api/invoices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    showToast('Invoice updated');
  } else {
    await api('/api/invoices', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    showToast('Invoice created');
  }
  $('invoiceDialog').close();
  await loadDashboard();
});

$('deleteInvoiceBtn').addEventListener('click', async () => {
  const id = $('editInvoiceId').value;
  if (!id) return;
  await api(`/api/invoices/${encodeURIComponent(id)}`, { method: 'DELETE' });
  $('invoiceDialog').close();
  showToast('Invoice deleted');
  await loadDashboard();
});

$('openNewBatchBtn').addEventListener('click', () => {
  $('bTitle').value = '';
  $('bDescription').value = '';
  $('batchDialog').showModal();
  $('bTitle').focus();
});
$('closeBatchDialogBtn').addEventListener('click', () => $('batchDialog').close());
$('cancelBatchDialogBtn').addEventListener('click', () => $('batchDialog').close());
$('batchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/batches', {
    method: 'POST',
    body: JSON.stringify({
      title: $('bTitle').value,
      description: $('bDescription').value,
    }),
  });
  $('batchDialog').close();
  showToast('Approval batch created');
  await loadDashboard();
});

$('openConnectBtn').addEventListener('click', () => {
  const mcpUrl = `${state.baseUrl}/mcp`;
  $('mcpUrlInput').value = mcpUrl;
  $('claudeDesktopConfig').textContent = JSON.stringify(
    {
      mcpServers: {
        ledgerlink: {
          command: 'npx',
          args: ['-y', 'mcp-remote', mcpUrl],
        },
      },
    },
    null,
    2
  );
  $('connectDialog').showModal();
});
$('closeConnectDialogBtn').addEventListener('click', () => $('connectDialog').close());
$('doneConnectDialogBtn').addEventListener('click', () => $('connectDialog').close());
$('copyMcpUrlBtn').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('mcpUrlInput').value);
  showToast('MCP URL copied!');
});
$('copySamplePromptBtn').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('samplePromptBlock').textContent);
  showToast('Sample prompt copied!');
});

installDialogLightDismissFallback();
checkSession();
