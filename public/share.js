const CURRENCY_SYMBOLS = {
  INR: '₹',
  USD: '$',
  SGD: 'S$',
  EUR: '€',
  GBP: '£',
  AUD: 'A$',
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

function statusPill(status) {
  const labels = {
    pending: ['Pending Review', 'pill-amber'],
    approved: ['Approved', 'pill-green'],
    paid: ['Paid', 'pill-blue'],
    rejected: ['Rejected', 'pill-red'],
    open: ['Open for Approval', 'pill-amber'],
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

const token = window.location.pathname.split('/').filter(Boolean).pop();
let currentBatch = null;

async function loadShareBatch() {
  const res = await fetch(`/api/share/${encodeURIComponent(token)}`);
  if (!res.ok) {
    $('shareError').classList.remove('hidden');
    return;
  }
  const { batch } = await res.json();
  currentBatch = batch;
  $('shareContent').classList.remove('hidden');
  $('shareWorkspaceSub').textContent = `${batch.workspace_name} • Live Batch`;
  $('batchTitle').textContent = batch.title;
  $('batchDesc').textContent = batch.description || 'Structured invoice payout batch prepared via Claude MCP.';
  $('batchStatusBadge').innerHTML = statusPill(batch.status);
  $('downloadCsvBtn').href = `/api/share/${encodeURIComponent(token)}/csv`;

  const totalsEntries = Object.entries(batch.totals_by_currency || {});
  $('shareTotalsGrid').innerHTML = `
    <div class="card kpi-card" style="box-shadow:none; background:#f8fafc;">
      <div class="kpi-label">Batch Total</div>
      <div class="kpi-value tabular">${
        totalsEntries.length
          ? escapeHtml(totalsEntries.map(([c, v]) => formatMoney(v, c)).join(' · '))
          : '₹0.00'
      }</div>
      <div class="kpi-sub">${batch.invoice_count} invoice(s)</div>
    </div>
    <div class="card kpi-card" style="box-shadow:none; background:#f8fafc;">
      <div class="kpi-label">Approved / Pending</div>
      <div class="kpi-value tabular">${batch.status_counts.approved + batch.status_counts.paid} / ${batch.invoice_count}</div>
      <div class="kpi-sub">${batch.status_counts.pending} pending review</div>
    </div>
  `;

  if (batch.approver_name || batch.approver_note) {
    $('lastApproverBox').classList.remove('hidden');
    $('lastApproverBox').innerHTML = `
      <strong>Latest Sign-Off:</strong> ${escapeHtml(batch.approver_name || 'Approver')}<br/>
      <span>${escapeHtml(batch.approver_note || batch.status)}</span>
    `;
  }

  $('shareInvoicesList').innerHTML = batch.invoices
    .map((inv) => {
      const itemsRows = inv.line_items
        .map(
          (li) => `
          <tr>
            <td>${escapeHtml(li.description)}</td>
            <td class="tabular">${li.qty}</td>
            <td class="tabular">${escapeHtml(formatMoney(li.unit_price, inv.currency))}</td>
            <td class="tabular" style="text-align:right; font-weight:600;">${escapeHtml(formatMoney(li.qty * li.unit_price, inv.currency))}</td>
          </tr>
        `
        )
        .join('');

      return `
        <div class="card" style="padding: 18px 20px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap; margin-bottom: 12px;">
            <div>
              <div style="font-size:16px; font-weight:700;">${escapeHtml(inv.vendor_name)}</div>
              <div style="font-size:12.5px; color:var(--text-soft);">
                Invoice #${escapeHtml(inv.invoice_number || '—')} · ${escapeHtml(inv.category)} · Due ${escapeHtml(inv.due_date || '—')}
              </div>
            </div>
            <div style="text-align:right;">
              ${statusPill(inv.status)}
              <div class="tabular" style="font-size:18px; font-weight:700; margin-top:4px;">${escapeHtml(formatMoney(inv.total, inv.currency))}</div>
            </div>
          </div>

          <div class="table-wrap" style="border:1px solid var(--border); border-radius:8px; margin-bottom:10px;">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Unit Price</th>
                  <th style="text-align:right;">Amount</th>
                </tr>
              </thead>
              <tbody>${itemsRows}</tbody>
            </table>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; font-size:12.5px; color:var(--text-muted);">
            <div>
              Subtotal: <strong class="tabular">${escapeHtml(formatMoney(inv.subtotal, inv.currency))}</strong> ·
              Tax (${inv.tax_rate}%): <strong class="tabular">${escapeHtml(formatMoney(inv.tax_amount, inv.currency))}</strong>
              ${inv.reviewer_note ? `· Note: <em>${escapeHtml(inv.reviewer_note)}</em>` : ''}
            </div>
            <div class="actions-row no-print">
              <button type="button" class="btn btn-success btn-sm inv-decision-btn" data-id="${escapeHtml(inv.id)}" data-status="approved">Approve</button>
              <button type="button" class="btn btn-danger-outline btn-sm inv-decision-btn" data-id="${escapeHtml(inv.id)}" data-status="rejected">Reject</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  for (const btn of $('shareInvoicesList').querySelectorAll('.inv-decision-btn')) {
    btn.addEventListener('click', async () => {
      const approverName = $('approverName').value.trim();
      await fetch(`/api/share/${encodeURIComponent(token)}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          approver_name: approverName || currentBatch.approver_name || 'External Approver',
          invoice_updates: [{ id: btn.dataset.id, status: btn.dataset.status }],
        }),
      });
      showToast(`Invoice marked ${btn.dataset.status}`);
      await loadShareBatch();
    });
  }
}

let clickedDecision = 'approved';
for (const btn of $('decisionForm').querySelectorAll('button[data-decision]')) {
  btn.addEventListener('click', () => {
    clickedDecision = btn.dataset.decision;
  });
}

$('decisionForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await fetch(`/api/share/${encodeURIComponent(token)}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: clickedDecision,
      approver_name: $('approverName').value,
      approver_note: $('approverNote').value,
    }),
  });
  if (res.ok) {
    showToast(clickedDecision === 'approved' ? 'Batch approved!' : 'Requested changes!');
    await loadShareBatch();
  }
});

$('printSheetBtn').addEventListener('click', () => window.print());

loadShareBatch();
