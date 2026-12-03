'use client';

import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';
import { gmailImportCategory, selectedGmailTransactions, stageGmailAlerts, type AlertSelection } from '@/lib/bank-alert';
import { CATEGORIES, money, validDate, type Transaction } from '@/lib/finance';
import { GMAIL_READ_SCOPE, GMAIL_SCAN_LIMIT, scanGmailAlerts, type GmailAlertScan } from '@/lib/gmail';

type TokenResponse = { access_token?: string; scope?: string; error?: string };
type TokenClientOptions = {
  client_id: string;
  scope: string;
  include_granted_scopes: boolean;
  callback: (response: TokenResponse) => void;
  error_callback: () => void;
};
type GoogleWindow = Window & {
  google?: { accounts?: { oauth2?: { initTokenClient(options: TokenClientOptions): { requestAccessToken(options: { prompt: string }): void } } } };
};

export function GmailImport({ clientId, initialMonth, transactions, saving, onImport }: {
  clientId: string;
  initialMonth: string;
  transactions: Transaction[];
  saving: boolean;
  onImport: (entries: Transaction[]) => Promise<void>;
}) {
  const [month, setMonth] = useState(initialMonth);
  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState<'authorize' | 'scan' | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<GmailAlertScan | null>(null);
  const [rows, setRows] = useState<AlertSelection[]>([]);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  function scan() {
    if (request.current || saving || !validDate(month + '-01')) return;
    const oauth = (window as GoogleWindow).google?.accounts?.oauth2;
    if (!oauth) {
      setError('Google sign-in could not load. Reopen the importer and try again.');
      return;
    }
    const operation = new AbortController();
    request.current = operation;
    setProgress('authorize');
    setError('');
    setResult(null);
    setRows([]);
    const active = () => request.current === operation && !operation.signal.aborted;
    function finish(message = '') {
      if (!active()) return;
      request.current = null;
      setProgress(null);
      setError(message);
    }
    try {
      const client = oauth.initTokenClient({
        client_id: clientId,
        scope: GMAIL_READ_SCOPE,
        include_granted_scopes: false,
        error_callback: () => finish('Google sign-in did not finish. Try again when you’re ready.'),
        callback: async response => {
          if (!active()) return;
          if (response.error || !response.access_token || !response.scope?.split(/\s+/).includes(GMAIL_READ_SCOPE)) {
            finish('Gmail read access was not granted. Confirm access in Google to scan your alerts.');
            return;
          }
          setProgress('scan');
          try {
            const found = await scanGmailAlerts(response.access_token, month, operation.signal);
            if (!active()) return;
            setResult(found);
            setRows(stageGmailAlerts(found.alerts, transactions));
            finish();
          } catch (failure) {
            const message = failure instanceof Error && failure.name === 'Error'
              ? failure.message : 'The scan could not finish. Try again.';
            finish(message);
          }
        },
      });
      client.requestAccessToken({ prompt: 'select_account' });
    } catch { finish('Google sign-in could not start. Try again.'); }
  }

  function changeType(id: string, type: AlertSelection['type']) {
    setRows(current => current.map(row => row.id === id ? { ...row, type, selected: Boolean(type) && (row.selected || !row.possibleDuplicate) } : row));
  }

  function changeCategory(id: string, category: string) {
    setRows(current => current.map(row => row.id === id ? { ...row, category } : row));
  }

  const selectedCount = rows.filter(row => row.selected).length;
  return (
    <>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onReady={() => setReady(true)}
        onError={() => setError('Google sign-in could not load. Check your connection and reopen the importer.')}
      />
      <p className="review-text">Finch searches Gmail for bank, card and UPI alerts in the month you select.</p>
      <p className="field-help">Google grants read-only mailbox access. Finch checks matching messages in your browser and saves only the transactions you approve. Reviews for these records use guided analysis.</p>
      <div className="panel-actions">
        <label className="field">
          <span className="label">Alert month</span>
          <input className="input" type="month" value={month} min="1900-01" max="2199-12" disabled={!!progress || saving} onChange={event => {
            setMonth(event.target.value);
            setResult(null);
            setRows([]);
            setError('');
          }} />
        </label>
        <button className="btn btn-secondary" type="button" onClick={scan} disabled={!ready || !!progress || saving || !validDate(month + '-01')}>
          {progress === 'authorize' ? 'Waiting for Google…' : progress === 'scan' ? 'Checking alerts…' : 'Scan Gmail alerts'}
        </button>
      </div>
      {error && <p role="alert" className="error-banner">{error}</p>}
      {result && (
        <>
          <p role="status" className="review-text gmail-scan-status">{result.scanned} messages checked. {result.skipped} skipped. {result.alerts.length - rows.length} already imported or repeated.</p>
          {result.limited && <p className="field-help">This scan reached the limit of {GMAIL_SCAN_LIMIT} matching messages.</p>}
          {rows.length === 0 ? <p className="field-help">No new transaction alerts to import in this month.</p> : (
            <>
              <p className="field-help">Check senders, amounts and suggested categories before importing. Choose a type for credits and review possible matches.</p>
              <div className="csv-preview">
                <table className="transaction-table">
                  <thead><tr><th>Import</th><th>Alert</th><th>Type and category</th><th className="amount">Amount</th></tr></thead>
                  <tbody>
                    {rows.map(row => (
                      <tr key={row.id}>
                        <td>
                          <input type="checkbox" aria-label={'Include ' + row.description + ' on ' + row.date} checked={row.selected}
                            disabled={saving || !row.type} onChange={event => setRows(current => current.map(item =>
                              item.id === row.id ? { ...item, selected: event.target.checked } : item))} />
                        </td>
                        <td>
                          <div className="merchant-name">{row.description}</div>
                          <div className="merchant-note gmail-alert-sender">{row.date} · {row.sender}</div>
                          {row.possibleDuplicate && <div className="merchant-note">Possible match in your ledger</div>}
                        </td>
                        <td>
                          <div className="gmail-alert-fields">
                            <select className="select" aria-label={'Type for ' + row.description + ' on ' + row.date} value={row.type}
                              disabled={saving} onChange={event => changeType(row.id, event.target.value as AlertSelection['type'])}>
                              {row.direction === 'credit' ? <><option value="">Choose type</option><option value="income">Income</option><option value="refund">Refund</option></> : <option value="expense">Expense</option>}
                              <option value="transfer">Transfer</option>
                            </select>
                            <label>
                              <span className="merchant-note">Category</span>
                              <select className="select" aria-label={'Category for ' + row.description + ' on ' + row.date} value={gmailImportCategory(row)}
                                disabled={saving || !row.type || row.type === 'transfer'} onChange={event => changeCategory(row.id, event.target.value)}>
                                {CATEGORIES.map(category => <option key={category} value={category}>{category.charAt(0).toUpperCase() + category.slice(1)}</option>)}
                              </select>
                            </label>
                          </div>
                        </td>
                        <td className="amount">{money(row.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="panel-actions gmail-scan-status">
                <button className="btn btn-primary" type="button" disabled={saving || selectedCount === 0}
                  onClick={() => void onImport(selectedGmailTransactions(rows, new Date().toISOString()))}>
                  {saving ? 'Importing…' : 'Import ' + selectedCount + (selectedCount === 1 ? ' transaction' : ' transactions')}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
