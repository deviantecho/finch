'use client';

import { ArrowDownToLine, LockKeyhole, Search } from 'lucide-react';
import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';
import { gmailImportCategory, selectedGmailTransactions, stageGmailAlerts, type AlertSelection } from '@/lib/bank-alert';
import { CATEGORIES, money, validDate, type Transaction } from '@/lib/finance';
import { GMAIL_READ_SCOPE, GMAIL_SCAN_LIMIT, scanGmailAlerts, type GmailAlertScan } from '@/lib/gmail';
import { Modal } from './modal';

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
const alertDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function GmailImport({ clientId, initialMonth, currency, transactions, saving, onClose, onImport }: {
  clientId: string;
  initialMonth: string;
  currency: string;
  transactions: Transaction[];
  saving: boolean;
  onClose: () => void;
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
            const found = await scanGmailAlerts(response.access_token, month, operation.signal, fetch, currency);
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
  const repeatedCount = result ? result.alerts.length - rows.length : 0;
  const scanLabel = progress === 'authorize' ? 'Waiting for Google…' : progress === 'scan' ? 'Checking alerts…' : 'Scan Gmail alerts';
  const footer = rows.length ? (
    <>
      <p className="gmail-selection" aria-live="polite"><strong>{selectedCount} of {rows.length}</strong> selected</p>
      <button className="btn btn-primary" type="button" disabled={saving || selectedCount === 0}
        onClick={() => void onImport(selectedGmailTransactions(rows, new Date().toISOString()))}>
        <ArrowDownToLine size={16} aria-hidden="true" />
        {saving ? 'Importing…' : selectedCount ? `Import ${selectedCount} ${selectedCount === 1 ? 'transaction' : 'transactions'}` : 'Import selected'}
      </button>
    </>
  ) : null;

  return (
    <Modal title="Import Gmail alerts" className="gmail-import-dialog" onClose={onClose} footer={footer}>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onReady={() => setReady(true)}
        onError={() => setError('Google sign-in could not load. Check your connection and reopen the importer.')}
      />
      <div className="gmail-scan">
        <div className="gmail-scan-controls">
          <label className="field">
            <span className="label">Alert month</span>
            <input className="input" type="month" value={month} min="1900-01" max="2199-12" disabled={!!progress || saving} onChange={event => {
              setMonth(event.target.value);
              setResult(null);
              setRows([]);
              setError('');
            }} />
          </label>
          <button className={`btn ${result ? 'btn-secondary' : 'btn-primary'}`} type="button" onClick={scan} disabled={!ready || !!progress || saving || !validDate(month + '-01')}>
            <Search size={15} aria-hidden="true" />{scanLabel}
          </button>
        </div>
        <p className="gmail-privacy"><LockKeyhole size={14} aria-hidden="true" /> Read-only access. Finch checks for {currency} alerts in your browser.</p>
        {progress && <p className="sr-only" role="status">{scanLabel}</p>}
        {error && <p role="alert" className="error-banner">{error}</p>}
      </div>
      {result && (
        <section className="gmail-review" aria-label="Gmail scan results">
          <div className="gmail-review-heading">
            <h3>{rows.length ? `${rows.length} ${rows.length === 1 ? 'alert' : 'alerts'} to review` : 'No new alerts to import'}</h3>
            <p className="gmail-scan-summary" role="status">
              {result.scanned} {result.scanned === 1 ? 'email' : 'emails'} checked
              {result.skipped > 0 && ` · ${result.skipped} skipped`}
              {repeatedCount > 0 && ` · ${repeatedCount} ${repeatedCount === 1 ? 'repeat' : 'repeats'}`}
            </p>
          </div>
          {result.limited && <p className="gmail-limit">Scan limit reached. Checked {GMAIL_SCAN_LIMIT} matching emails.</p>}
          {rows.length === 0 ? <p className="gmail-empty">Choose another month to search for more alerts.</p> : (
            <ul className="gmail-alert-list" aria-label="Transaction alerts">
              {rows.map(row => (
                <li className="gmail-alert-row" data-selected={row.selected} key={row.id}>
                  <label className="gmail-alert-check">
                    <input type="checkbox" aria-label={'Include ' + row.description + ' on ' + row.date} checked={row.selected}
                      disabled={saving || !row.type} onChange={event => setRows(current => current.map(item =>
                        item.id === row.id ? { ...item, selected: event.target.checked } : item))} />
                  </label>
                  <div className="gmail-alert-info">
                    <p className="gmail-alert-name">{row.description}</p>
                    <p className="gmail-alert-meta"><time dateTime={row.date}>{alertDate.format(new Date(row.date))}</time> · {row.sender}</p>
                    {row.possibleDuplicate && <p className="gmail-match-note">Possible match in your ledger</p>}
                  </div>
                  <p className="gmail-alert-amount">{money(row.amount, currency)}</p>
                  <div className="gmail-alert-fields">
                    <label className="gmail-alert-field">
                      <span>Type</span>
                      <select className="select" aria-label={'Type for ' + row.description + ' on ' + row.date} value={row.type}
                        disabled={saving} onChange={event => changeType(row.id, event.target.value as AlertSelection['type'])}>
                        {row.direction === 'credit' ? <><option value="">Choose type</option><option value="income">Income</option><option value="refund">Refund</option></> : <option value="expense">Expense</option>}
                        <option value="transfer">Transfer</option>
                      </select>
                    </label>
                    <label className="gmail-alert-field">
                      <span>Category</span>
                      <select className="select" aria-label={'Category for ' + row.description + ' on ' + row.date} value={gmailImportCategory(row)}
                        disabled={saving || !row.type || row.type === 'transfer'} onChange={event => changeCategory(row.id, event.target.value)}>
                        {CATEGORIES.map(category => <option key={category} value={category}>{category.charAt(0).toUpperCase() + category.slice(1)}</option>)}
                      </select>
                    </label>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </Modal>
  );
}
