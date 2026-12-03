'use client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Check, CheckCircle2, CircleHelp, Download, FileUp, LayoutDashboard, LoaderCircle, Pencil, Plus, Search, Settings2, ShieldCheck, Sparkles, Target, Trash2, Wallet, X, CreditCard, CalendarDays, ReceiptText, RefreshCw, LogOut } from 'lucide-react';
import { CATEGORIES, CATEGORY_COLORS, emptyState, filterTransactions, money, monthlyTrend, outstandingBills, reviewFinance, summary, toMinor, validateState, type FinanceState, type Transaction, type Finding } from '@/lib/finance';
import { seedState } from '@/lib/seed';
import { ReviewAnswer } from './review-answer';
import { exportCSV, mergeImported, parseCSV } from '@/lib/csv';
import { isGmailTransaction } from '@/lib/bank-alert';
import { GmailImport } from './gmail-import';
import { Modal } from './modal';
type Page = 'Overview' | 'Transactions' | 'Budgets' | 'Recurring bills' | 'Money review' | 'Savings goals' | 'Settings';
type Mode = 'demo' | 'personal';
type AccountUser = { name: string; email: string; username?: string };
type WorkspaceResponse = { error?: string; user: AccountUser | null; state: unknown; version: number; aiConfigured: boolean; storageConfigured: boolean };
type Editor = { kind: 'transaction' | 'budget' | 'bill' | 'goal' | 'opening'; id?: string; values: Record<string, string> };
type Review = { mode: 'live' | 'guided'; answer: string; steps: { name: string; detail: string }[]; findings: Finding[]; model?: string };
const NAV = [
  { name: 'Overview', icon: LayoutDashboard }, { name: 'Transactions', icon: ReceiptText },
  { name: 'Budgets', icon: Wallet }, { name: 'Recurring bills', icon: CalendarDays },
  { name: 'Money review', icon: Sparkles }, { name: 'Savings goals', icon: Target },
  { name: 'Settings', icon: Settings2 },
] as const;
const DEMO_KEY = 'finch-demo-v1';
const GMAIL_CLIENT_ID = process.env.NEXT_PUBLIC_FINCH_GMAIL_CLIENT_ID?.trim() ?? '';
function FinchMark() { return <span className="finch-mark" aria-hidden="true" />; }
const chartNumber = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const today = () => new Date().toLocaleDateString('en-CA');
const monthLabel = (s: string) => new Date(`${s}-01T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const dateLabel = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const zeroMinor = (s: string) => /^0(?:\.0{1,2})?$/.test(s.trim()) ? 0 : toMinor(s);
function download(name: string, content: string, type = 'text/plain') { const url = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
function getDemo() { const raw = localStorage.getItem(DEMO_KEY); return raw ? validateState(JSON.parse(raw)) : seedState(); }

export default function Finch() {
  const [state, setState] = useState<FinanceState | null>(null), [mode, setMode] = useState<Mode>('demo'), [page, setPage] = useState<Page>('Overview');
  const [user, setUser] = useState<AccountUser | null>(null), [version, setVersion] = useState(0), [month, setMonth] = useState('2026-11');
  const [aiConfigured, setAIConfigured] = useState(false), [accountChecked, setAccountChecked] = useState(false), [mobile, setMobile] = useState(false), [saving, setSaving] = useState(false), [reviewing, setReviewing] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null), [editor, setEditor] = useState<Editor | null>(null), [formError, setFormError] = useState('');
  const [search, setSearch] = useState(''), [type, setType] = useState('all'), [category, setCategory] = useState('all'), [question, setQuestion] = useState(''), [consent, setConsent] = useState(false);
  const [review, setReview] = useState<Review | null>(null), [evidence, setEvidence] = useState<Finding | null>(null), [csvImport, setCSVImport] = useState<ReturnType<typeof parseCSV> | null>(null);
  const [gmailImport, setGmailImport] = useState(false);
  const [storageConfigured, setStorageConfigured] = useState(false), [authMode, setAuthMode] = useState<'login' | 'register' | null>(null), [authBusy, setAuthBusy] = useState(false), [authError, setAuthError] = useState('');
  const [authUsername, setAuthUsername] = useState(''), [authPassword, setAuthPassword] = useState(''), [authName, setAuthName] = useState('');
  const [confirmation, setConfirmation] = useState<{ title: string; detail: string; action: () => Promise<boolean> } | null>(null);
  const lock = useRef(false), current = useRef<FinanceState | null>(null), csvInput = useRef<HTMLInputElement>(null), backupInput = useRef<HTMLInputElement>(null);
  const notify = (text: string, error = false) => setToast({ text, error });
  useEffect(() => { try { const initial = getDemo(); setState(initial); current.current = initial; } catch { const initial = seedState(); setState(initial); current.current = initial; notify('The saved demo could not be read. A fresh demo is shown; personal records are unaffected.', true); } fetch('/api/workspace').then(async (r) => { const d = await r.json() as Review & WorkspaceResponse; if (!r.ok) throw new Error(d.error || 'Could not load your account.'); setUser(d.user); setAIConfigured(!!d.aiConfigured); setStorageConfigured(!!d.storageConfigured); setVersion(d.version || 0); if (d.user && localStorage.getItem('finch-workspace-mode') === 'personal') { const data = validateState(d.state); setState(data); current.current = data; setMode('personal'); setMonth(today().slice(0, 7)); } }).catch((e) => notify(e.message, true)).finally(() => setAccountChecked(true)); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 7000); return () => clearTimeout(t); }, [toast]);
  const busy = saving || reviewing || authBusy;
  const hasGmailEntries = state?.transactions.some(isGmailTransaction) ?? false;
  const liveReviewAvailable = aiConfigured && !hasGmailEntries;
  const gmailAvailable = Boolean(GMAIL_CLIENT_ID) && mode === 'personal' && Boolean(user);
  async function save(next: FinanceState, action: string, detail = action): Promise<boolean> {
    if (lock.current) return false; lock.current = true; setSaving(true);
    try { const updated = validateState({ ...next, audit: [{ id: crypto.randomUUID(), date: new Date().toISOString(), action, detail }, ...next.audit].slice(0, 2000) }); if (mode === 'demo') localStorage.setItem(DEMO_KEY, JSON.stringify(updated)); else { const r = await fetch('/api/workspace', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: updated, version }) }); const d = await r.json() as Review & WorkspaceResponse; if (!r.ok) throw new Error(r.status === 409 ? 'This workspace changed in another tab. Reload before trying again; your change was not saved.' : d.error || 'Could not save.'); setVersion(d.version); } current.current = updated; setState(updated); setReview(null); notify(`${action}. ${mode === 'demo' ? 'Saved in this demo browser.' : 'Personal workspace saved.'}`); return true; } catch (e) { notify((e as Error).message, true); return false; } finally { lock.current = false; setSaving(false); }
  }
  async function switchWorkspace(next: Mode) { if (busy || next === mode) return; if (next === 'personal' && !user) { setAuthError(''); setAuthPassword(''); setAuthMode('login'); return; } setSaving(true); try { let updated: FinanceState; if (next === 'demo') updated = getDemo(); else { const r = await fetch('/api/workspace'); const d = await r.json() as Review & WorkspaceResponse; if (!r.ok || !d.user) throw new Error(d.error || 'Please sign in again.'); updated = validateState(d.state); setVersion(d.version); setUser(d.user); setAIConfigured(!!d.aiConfigured); setStorageConfigured(!!d.storageConfigured); } current.current = updated; setState(updated); setMode(next); setMonth(next === 'demo' ? '2026-11' : today().slice(0, 7)); setReview(null); setConsent(false); localStorage.setItem('finch-workspace-mode', next); } catch (e) { notify((e as Error).message, true); } finally { setSaving(false); } }
  async function submitAuth(e: FormEvent) {
    e.preventDefault(); if (!authMode || authBusy || !storageConfigured) return; setAuthBusy(true); setAuthError('');
    try { const r = await fetch(`/api/auth/${authMode === 'register' ? 'register' : 'login'}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: authUsername.trim().toLowerCase(), password: authPassword, ...(authMode === 'register' ? { name: authName.trim() || authUsername.trim() } : {}) }) }); const d = await r.json() as { error?: string }; if (!r.ok) throw new Error(d.error || 'Could not sign in.'); const response = await fetch('/api/workspace'); const data = await response.json() as WorkspaceResponse; if (!response.ok || !data.user) throw new Error(data.error || 'Could not open your workspace.'); const loaded = validateState(data.state); setUser(data.user); setVersion(data.version); setAIConfigured(!!data.aiConfigured); setStorageConfigured(!!data.storageConfigured); current.current = loaded; setState(loaded); setMode('personal'); setMonth(today().slice(0, 7)); setReview(null); setConsent(false); localStorage.setItem('finch-workspace-mode', 'personal'); setAuthMode(null); setAuthPassword(''); notify('Your personal workspace is ready.'); } catch (e) { setAuthError((e as Error).message); } finally { setAuthBusy(false); }
  }
  async function signOut() {
    if (busy) return; setAuthBusy(true);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!response.ok) throw new Error('Could not sign out. Please try again.');
      // Clear personal data immediately after revocation, even if demo storage is corrupt or unavailable.
      const fallback = seedState(); current.current = fallback; setState(fallback); setUser(null); setMode('demo'); setMonth('2026-11'); setPage('Overview'); setReview(null); setConsent(false); setQuestion(''); setEditor(null); setEvidence(null); setCSVImport(null); setGmailImport(false); setConfirmation(null);
      let resetDemo = false;
      try { const demo = getDemo(); current.current = demo; setState(demo); } catch { resetDemo = true; }
      try { localStorage.setItem('finch-workspace-mode', 'demo'); } catch { /* Session revocation and clearing personal data do not depend on browser storage. */ }
      notify(resetDemo ? 'Signed out. A fresh fictional demo is shown because browser storage was unavailable.' : 'Signed out. You are back in the fictional demo.');
    } catch (e) { notify((e as Error).message, true); } finally { setAuthBusy(false); }
  }
  function navigate(next: Page) {
    if (next !== page) window.scrollTo(0, 0);
    setPage(next);
    setMobile(false);
  }
  function openEditor(kind: Editor['kind'], item?: Record<string, unknown>) { if (busy) return; const values: Record<string, string> = kind === 'transaction' ? { type: 'expense', amount: '', category: 'food', description: '', date: mode === 'demo' ? `${month}-28` : today() } : kind === 'budget' ? { category: 'food', limit: '' } : kind === 'bill' ? { name: '', amount: '', day: '1', category: 'subscriptions', active: 'true' } : kind === 'goal' ? { name: '', target: '', saved: '0' } : { openingBalance: String((state?.openingBalance || 0) / 100) }; if (item) for (const [k, v] of Object.entries(item)) values[k] = ['amount', 'limit', 'target', 'saved'].includes(k) ? String(Number(v) / 100) : String(v); setEditor({ kind, id: item?.id ? String(item.id) : undefined, values }); setFormError(''); }
  async function submitEditor(e: FormEvent) { e.preventDefault(); if (!editor || !state || busy) return; try { const next = structuredClone(state), v = editor.values, id = editor.id || crypto.randomUUID(); if (editor.kind === 'transaction') { const previous = next.transactions.find((t) => t.id === id); const item: Transaction = { id, type: v.type as Transaction['type'], amount: toMinor(v.amount), category: v.category, description: v.description.trim(), date: v.date, createdAt: previous?.createdAt || new Date().toISOString() }; next.transactions = previous ? next.transactions.map((t) => t.id === id ? item : t) : [item, ...next.transactions]; } else if (editor.kind === 'budget') { const item = { id, category: v.category, limit: zeroMinor(v.limit) }; next.budgets = editor.id ? next.budgets.map((b) => b.id === id ? item : b) : [...next.budgets, item]; } else if (editor.kind === 'bill') { const item = { id, name: v.name.trim(), amount: toMinor(v.amount), day: Number(v.day), category: v.category, active: v.active === 'true' }; next.bills = editor.id ? next.bills.map((b) => b.id === id ? item : b) : [...next.bills, item]; } else if (editor.kind === 'goal') { const item = { id, name: v.name.trim(), target: toMinor(v.target), saved: zeroMinor(v.saved) }; next.goals = editor.id ? next.goals.map((g) => g.id === id ? item : g) : [...next.goals, item]; } else next.openingBalance = zeroMinor(v.openingBalance); validateState(next); if (await save(next, editor.kind === 'opening' ? 'Opening balance updated' : `${title(editor.kind)} ${editor.id ? 'updated' : 'added'}`)) setEditor(null); } catch (error) { setFormError((error as Error).message); } }
  function remove(kind: 'transactions' | 'budgets' | 'bills' | 'goals', id: string, label: string) { setConfirmation({ title: `Delete ${label}?`, detail: 'This removes the record from this workspace. Export a backup first if you may need it later.', action: async () => { const next = structuredClone(current.current!); next[kind] = next[kind].filter((item) => item.id !== id) as never; return save(next, `${title(label)} deleted`); } }); }
  async function runReview(preset?: string) { if (!state || busy) return; navigate('Money review'); if (mode === 'personal' && liveReviewAvailable && !consent) { notify('Confirm the data-sharing checkbox before starting your personal AI review.', true); return; } setReviewing(true); setReview(null); try { const r = await fetch('/api/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, month, question: preset || question.trim() || 'Review my money this month: spending changes, upcoming bills and one useful next step.', ...(mode === 'demo' ? { state } : {}), consent }), signal: AbortSignal.timeout(110000) }); const d = await r.json() as Review & WorkspaceResponse; if (!r.ok) throw new Error(d.error || 'The review could not finish.'); setReview(d); } catch (e) { notify((e as Error).name === 'TimeoutError' ? 'The review took too long. Your records are unchanged. Try a narrower question.' : (e as Error).message, true); } finally { setReviewing(false); } }
  async function fileImport(file?: File) { if (!file) return; if (file.size > 5_000_000) return notify('Choose a CSV smaller than 5 MB.', true); setCSVImport(parseCSV(await file.text())); }
  async function importGmailEntries(entries: Transaction[]) {
    const ledger = current.current;
    if (!gmailAvailable || !ledger || busy) return;
    const ids = new Set(ledger.transactions.map(entry => entry.id));
    const fresh = entries.filter(entry => {
      if (!isGmailTransaction(entry) || ids.has(entry.id)) return false;
      ids.add(entry.id);
      return true;
    });
    if (!fresh.length) { notify('These alerts are already in your ledger.'); return; }
    if (await save({ ...ledger, transactions: [...fresh, ...ledger.transactions] }, 'Gmail alerts imported', fresh.length + ' confirmed transactions added.')) {
      setConsent(false);
      setGmailImport(false);
    }
  }
  async function restore(file?: File) { if (!file) return; try { if (file.size > 5_000_000) throw new Error('Backup must be smaller than 5 MB.'); const data = JSON.parse(await file.text()), restored = validateState(data.state || data); setConfirmation({ title: 'Restore this backup?', detail: `Replace this ${mode} workspace with ${restored.transactions.length} transactions, ${restored.budgets.length} budgets, ${restored.bills.length} bills and ${restored.goals.length} goals?`, action: () => save(restored, 'Backup restored') }); } catch (e) { notify(`Could not restore: ${(e as Error).message}`, true); } }
  if (!state) return <div className="loading-screen"><FinchMark /><h1>Finch</h1><p>Opening your workspace…</p></div>;
  const totals = summary(state, month), checks = reviewFinance(state, month), bills = outstandingBills(state, month);
  const monthTransactions = filterTransactions(state.transactions, { month }).sort((a, b) => b.date.localeCompare(a.date));
  const filtered = filterTransactions(state.transactions, { month, search, type, category }).sort((a, b) => b.date.localeCompare(a.date));
  const chart = monthlyTrend(state).map((p) => ({ ...p, label: new Date(`${p.month}-01T12:00:00`).toLocaleDateString('en-IN', { month: 'short' }), income: p.income / 100, expense: p.expense / 100 }));
  const breakdown = Object.entries(totals.categoryTotals).filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]);
  const notices = checks.findings.filter((f) => f.severity === 'warning').length;
  const changeMonth = (v: string) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) { setMonth(v); setReview(null); } };
  const field = (name: string, label: string, inputType = 'text', full = false) => <label className={`field ${full ? 'field-full' : ''}`}><span className="label">{label}</span><input className="input" type={inputType} required maxLength={name === 'description' ? 500 : 100} min={name === 'day' ? 1 : undefined} max={name === 'day' ? 31 : undefined} value={editor?.values[name] || ''} onChange={(e) => setEditor((old) => old && ({ ...old, values: { ...old.values, [name]: e.target.value } }))} /></label>;
  const select = (name: string, label: string, options: string[]) => <label className="field"><span className="label">{label}</span><select className="select" value={editor?.values[name]} onChange={(e) => setEditor((old) => old && ({ ...old, values: { ...old.values, [name]: e.target.value } }))}>{options.map((v) => <option key={v} value={v}>{name === 'active' ? v === 'true' ? 'Active' : 'Paused' : title(v)}</option>)}</select></label>;
  const empty = (heading: string, copy: string, button?: ReactNode) => (
    <div className="empty-state">
      <div className="empty-icon"><ReceiptText size={23} aria-hidden="true" /></div>
      <h3>{heading}</h3><p>{copy}</p>{button}
    </div>
  );
  const addTransaction = (
    <button className="btn btn-primary" disabled={busy} onClick={() => openEditor('transaction')}><Plus size={17} /> Add transaction</button>
  );

  function transactionTable(items: Transaction[], compact = false) {
    if (!items.length) return empty('No transactions this month', 'Add a payment or import a CSV to start tracking this month.', compact ? undefined : addTransaction);
    return (
      <div className="table-scroll">
        <table className={`transaction-table ledger-table${compact ? ' compact-ledger' : ''}`}>
          <thead><tr><th scope="col">Transaction</th><th scope="col">Category</th><th scope="col">Date</th><th scope="col" className="amount">Amount</th>{!compact && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{items.map(entry => {
            const credit = entry.type === 'income' || entry.type === 'refund';
            return (
              <tr key={entry.id}>
                <td className="transaction-merchant">
                  <div className="merchant-cell">
                    <span className="merchant-icon" style={{ background: `${CATEGORY_COLORS[entry.category]}18`, color: CATEGORY_COLORS[entry.category] }} aria-hidden="true">
                      {credit ? <ArrowDownLeft size={17} /> : entry.type === 'transfer' ? <RefreshCw size={16} /> : <CreditCard size={17} />}
                    </span>
                    <div className="merchant-text">
                      <div className="merchant-name">{entry.description}</div>
                      <div className="merchant-note">{title(entry.type)}<span className="mobile-transaction-date"> · {dateLabel(entry.date)}</span></div>
                    </div>
                  </div>
                </td>
                <td className="transaction-category"><span className="category-tag"><span className="category-dot" style={{ background: CATEGORY_COLORS[entry.category] }} />{title(entry.category)}</span></td>
                <td className="transaction-date">{dateLabel(entry.date)}</td>
                <td className={`amount transaction-amount${credit ? ' positive' : ''}`}>{entry.type === 'expense' ? '−' : credit ? '+' : ''}{money(entry.amount)}</td>
                {!compact && <td className="transaction-actions"><div className="card-actions">
                  <button className="icon-button" disabled={busy} aria-label={`Edit ${entry.description}`} onClick={() => openEditor('transaction', { ...entry })}><Pencil size={15} /></button>
                  <button className="icon-button" disabled={busy} aria-label={`Delete ${entry.description}`} onClick={() => remove('transactions', entry.id, 'transaction')}><Trash2 size={15} /></button>
                </div></td>}
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    );
  }

  const progress = (value: number, limit: number, color = 'var(--brand)') => (
    <div className="progress-track" aria-hidden="true"><div className="progress-fill" style={{ width: `${Math.min(100, Math.max(0, value / Math.max(limit, 1) * 100))}%`, background: color }} /></div>
  );

  return <div className="app-shell">
    <a className="skip-link" href="#workspace-main">Skip to workspace</a>
    <header className="app-masthead">
      <button className="brand" onClick={() => navigate('Overview')} aria-label="Finch home"><FinchMark /><span>Finch</span></button>
      <div className="masthead-actions">
        <span className="masthead-note" role="status">{saving ? 'Saving changes…' : mode === 'demo' ? 'Fictional demo' : 'Personal workspace'}</span>
        <div className="workspace-toggle" role="group" aria-label="Workspace">
          <button className={`workspace-choice ${mode === 'demo' ? 'active' : ''}`} aria-pressed={mode === 'demo'} disabled={busy} onClick={() => switchWorkspace('demo')}>Demo</button>
          <button className={`workspace-choice ${mode === 'personal' ? 'active' : ''}`} aria-pressed={mode === 'personal'} disabled={busy || !accountChecked} onClick={() => switchWorkspace('personal')}>My workspace</button>
        </div>
        <button className={`mobile-menu ${mobile ? 'is-open' : ''}`} aria-label={mobile ? 'Close navigation' : 'Open navigation'} aria-controls="workspace-navigation" aria-expanded={mobile} onClick={() => setMobile(!mobile)}><span /><span /></button>
      </div>
    </header>
    <nav id="workspace-navigation" className={`top-navigation ${mobile ? 'expanded' : ''}`} aria-label="Main navigation">
      {NAV.map(({ name, icon: Icon }) => (
        <button key={name} data-page={name} className={`nav-link ${page === name ? 'active' : ''}`} aria-current={page === name ? 'page' : undefined} onClick={() => navigate(name)}>
          <Icon size={18} strokeWidth={1.75} aria-hidden="true" /><span>{name}</span>
          {name === 'Money review' && notices > 0 && <span className="nav-count" aria-label={`${notices} findings`}>{notices}</span>}
        </button>
      ))}
      <span className="nav-currency"><span className="currency-mark" aria-hidden="true">₹</span>Workspace currency <strong>INR</strong></span>
    </nav>
    <main className="main-content" id="workspace-main" tabIndex={-1}>
      <div className="page-heading">
        <div className="heading-copy"><h1>{page}</h1></div>
        <div className="heading-actions">
          {!['Settings', 'Savings goals'].includes(page) && <label className="month-picker"><input aria-label="Selected month" type="month" min="1900-01" max="2199-12" disabled={busy} value={month} onChange={event => changeMonth(event.target.value)} /></label>}
          {['Overview', 'Transactions'].includes(page) && addTransaction}
          {page === 'Budgets' && <button className="btn btn-primary" disabled={busy} onClick={() => openEditor('budget')}><Plus size={17} /> Add budget</button>}
          {page === 'Recurring bills' && <button className="btn btn-primary" disabled={busy} onClick={() => openEditor('bill')}><Plus size={17} /> Add bill</button>}
          {page === 'Savings goals' && <button className="btn btn-primary" disabled={busy} onClick={() => openEditor('goal')}><Plus size={17} /> New goal</button>}
        </div>
      </div>
      {page === 'Overview' && <>
        <section className="wealth-stage" aria-label="Financial overview">
          <div className="balance-card">
            <div className="balance-primary">
              <h2 className="balance-label">Recorded balance</h2>
              <div className="balance-amount">{money(totals.balance)}</div>
              <p className="balance-meta">Through {monthLabel(month)}</p>
            </div>
            <div className="balance-foot">
              <span>After unmatched bills<strong>{money(totals.availableAfterBills)}</strong></span>
              <button className="balance-link" onClick={() => navigate('Recurring bills')}>View bills <ArrowUpRight size={14} /></button>
            </div>
          </div>
          <div className="wealth-metrics">
            <section className="metric-card"><h2 className="metric-label"><ArrowDownLeft size={17} /> Income</h2><strong>{money(totals.income)}</strong><small>{monthLabel(month)}</small></section>
            <section className="metric-card"><h2 className="metric-label"><ArrowUpRight size={17} /> Net spending</h2><strong>{money(totals.expense)}</strong><small>{totals.refunds ? `After ${money(totals.refunds)} in refunds` : monthLabel(month)}</small></section>
            <section className="metric-card"><h2 className="metric-label"><Wallet size={17} /> {totals.budgetTotal && totals.remainingBudget < 0 ? 'Over budget' : 'Budget remaining'}</h2><strong>{totals.budgetTotal ? money(Math.abs(totals.remainingBudget)) : '—'}</strong><small>{totals.budgetTotal ? `Of ${money(totals.budgetTotal)} planned` : 'Set category limits in Budgets'}</small></section>
          </div>
          <div className="panel cashflow-panel">
            <div className="panel-header">
              <div><h2 className="panel-title">Cash flow</h2><p className="panel-subtitle">Monthly totals across your ledger</p></div>
              <div className="chart-legend"><span><i />Income</span><span><i />Net spending</span></div>
            </div>
            <div className="chart-wrap">{chart.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chart} margin={{ left: 0, right: 16, top: 13, bottom: 8 }}>
                  <defs><linearGradient id="incomeFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#71b894" stopOpacity={0.28} /><stop offset="100%" stopColor="#71b894" stopOpacity={0.03} /></linearGradient></defs>
                  <CartesianGrid strokeDasharray="3 5" vertical={false} stroke="#dce7dd" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: '#506b60', fontSize: 11 }} dy={9} />
                  <YAxis width={42} axisLine={false} tickLine={false} tick={{ fill: '#506b60', fontSize: 11 }} tickFormatter={value => chartNumber.format(Number(value))} />
                  <Tooltip formatter={value => money(Math.round(Number(value) * 100))} cursor={{ stroke: '#b7c9bd' }} />
                  <Area name="Income" type="monotone" dataKey="income" stroke="#287654" strokeWidth={2.5} fill="url(#incomeFill)" activeDot={{ r: 4 }} isAnimationActive={false} />
                  <Area name="Net spending" type="monotone" dataKey="expense" stroke="#687968" strokeWidth={2} strokeDasharray="5 4" fill="transparent" activeDot={{ r: 4 }} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            ) : empty('No cash flow yet', 'Add transactions to see income and spending over time.')}</div>
          </div>
        </section>
        <div className="overview-lower">
          <div className="activity-column">
            <section className="panel activity-panel">
              <div className="panel-header"><div><h2 className="panel-title">Recent transactions</h2><p className="panel-subtitle">{monthTransactions.length} recorded in {monthLabel(month)}</p></div><button className="btn btn-ghost btn-small" onClick={() => navigate('Transactions')}>View all <ArrowRight size={16} /></button></div>
              {transactionTable(monthTransactions.slice(0, 5), true)}
            </section>
            <section className="panel plan-panel">
              <div className="panel-header"><h2 className="panel-title">Category budgets</h2><button className="btn btn-ghost btn-small" onClick={() => navigate('Budgets')}>View budgets <ArrowRight size={16} /></button></div>
              {state.budgets.length ? <div className="plan-grid">
                {state.budgets.slice(0, 3).map(plan => {
                  const spent = totals.categoryTotals[plan.category] || 0;
                  return <div key={plan.id}><div className="budget-top"><strong>{title(plan.category)}</strong></div>
                    {progress(spent, plan.limit, spent > plan.limit ? 'var(--danger)' : 'var(--brand)')}
                    <p className="plan-detail">{money(spent)} <span>of {money(plan.limit)}</span></p>
                  </div>;
                })}
              </div> : empty('No category budgets', 'Set a monthly limit for a spending category.', <button className="btn btn-secondary" onClick={() => navigate('Budgets')}>Set a budget</button>)}
            </section>
          </div>
          <aside className="insight-column" aria-label="Review and spending breakdown">
            <section className="agent-card">
              <div className="agent-card-heading"><span className="agent-mark"><Sparkles size={19} aria-hidden="true" /></span><span className="agent-status">{liveReviewAvailable ? 'Live AI' : 'Guided review'}</span></div>
              <h2 className="agent-title">Money review</h2>
              <p className="agent-copy">{notices ? `${notices} ${notices === 1 ? 'item needs' : 'items need'} a closer look this month.` : 'Review your spending, budgets and upcoming bills.'}</p>
              <button className="btn btn-primary agent-cta" disabled={busy} onClick={() => runReview()}>Review my money <ArrowRight size={16} /></button>
            </section>
            <section className="panel categories-panel">
              <div className="panel-header"><div><h2 className="panel-title">Spending by category</h2><p className="panel-subtitle">Net of refunds</p></div></div>
              {breakdown.length ? <ul className="category-ranking" aria-label="Spending ranked by category">
                {breakdown.map(([category, value]) => <li key={category}>
                  <div className="category-summary"><span><i className="category-dot" style={{ background: CATEGORY_COLORS[category] }} />{title(category)}</span><strong>{money(value)}</strong></div>
                  {progress(value, breakdown[0][1], CATEGORY_COLORS[category])}
                </li>)}
              </ul> : empty('No spending to show', 'Your categories appear here when you record an expense.')}
            </section>
          </aside>
        </div>
      </>}
    {page === 'Transactions' && <section className="panel"><div className="panel-header transaction-toolbar"><div className="transaction-filters"><label className="transaction-search"><Search size={17} /><input aria-label="Search transactions" placeholder="Search transactions…" value={search} onChange={(e) => setSearch(e.target.value)} /></label><select className="select" aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value)}><option value="all">All types</option>{['income', 'expense', 'transfer', 'refund'].map((v) => <option key={v}>{v}</option>)}</select><select className="select" aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="all">All categories</option>{CATEGORIES.map((v) => <option key={v} value={v}>{title(v)}</option>)}</select></div><div className="panel-actions"><button className="btn btn-secondary btn-small" disabled={busy} onClick={() => csvInput.current?.click()}><FileUp size={15} /> Import CSV</button>{gmailAvailable && <button className="btn btn-secondary btn-small" disabled={busy} onClick={() => setGmailImport(true)}>Import Gmail</button>}<button className="btn btn-secondary btn-small" onClick={() => download(`finch-${month}.csv`, exportCSV(filtered), 'text/csv;charset=utf-8')}><Download size={15} /> Export</button></div></div><p className="data-note">{filtered.length} transactions · {monthLabel(month)} · Transfers are excluded from income and spending.</p>{transactionTable(filtered)}</section>}
    {page === 'Budgets' && <><div className="summary-grid">{[['Monthly plan', money(totals.budgetTotal), `${state.budgets.length} category budgets`], ['Net spending', money(totals.expense), 'All recorded spending, less refunds'], ['Plan minus spending', money(totals.remainingBudget), 'Monthly limits minus net spending']].map(([label, value, note]) => <div className="metric-card" key={label}><div><p className="metric-label">{label}</p><h2 className="metric-value">{value}</h2><p className="metric-note">{note}</p></div></div>)}</div><div className="section-grid">{state.budgets.map((b) => { const spent = totals.categoryTotals[b.category] || 0, left = b.limit - spent; return <section className="panel budget-card" key={b.id}><div className="budget-top"><span className="category-tag"><span className="category-dot" style={{ background: CATEGORY_COLORS[b.category] }} /><strong>{title(b.category)}</strong></span><div className="card-actions"><button className="icon-button" disabled={busy} aria-label={`Edit ${b.category} budget`} onClick={() => openEditor('budget', { ...b })}><Pencil size={15} /></button><button className="icon-button" disabled={busy} aria-label={`Delete ${b.category} budget`} onClick={() => remove('budgets', b.id, 'budget')}><Trash2 size={15} /></button></div></div><div className="budget-amount">{money(spent)} <small>of {money(b.limit)}</small></div>{progress(spent, b.limit, left < 0 ? 'var(--danger)' : CATEGORY_COLORS[b.category])}<p className="budget-detail">{left < 0 ? `${money(-left)} above your plan` : `${money(left)} left in this category`}</p></section>; })}</div>{!state.budgets.length && <section className="panel">{empty('Start with one category', 'Choose an amount that reflects your own plan.', <button className="btn btn-primary" onClick={() => openEditor('budget')}>Create a budget</button>)}</section>}<p className="data-note">Budgets repeat each month. Updating a limit changes the plan shown for every month; transactions are unchanged.</p></>}
    {page === 'Recurring bills' && <><div className="summary-grid"><div className="metric-card"><div><p className="metric-label">Confirmed monthly bills</p><h2 className="metric-value">{money(state.bills.filter((b) => b.active).reduce((n, b) => n + b.amount, 0))}</h2><p className="metric-note">{state.bills.filter((b) => b.active).length} active schedules</p></div></div><div className="metric-card"><div><p className="metric-label">Still to match</p><h2 className="metric-value">{money(totals.upcomingTotal)}</h2><p className="metric-note">Includes overdue or unrecorded payments</p></div></div></div><section className="panel"><div className="panel-header"><div><h2 className="panel-title">Your regular payments</h2><p className="panel-subtitle">Only confirmed schedules. No automatic payments.</p></div></div><div className="bills-list">{state.bills.map((bill) => { const status = bills.find((b) => b.id === bill.id); return <div className="bill-row" key={bill.id}><div className="bill-icon"><CalendarDays size={21} /></div><div className="bill-info"><strong>{bill.name}</strong><span>{title(bill.category)} · {bill.active ? `Monthly on day ${bill.day}` : 'Paused'}</span></div><div className="bill-amount"><strong>{money(bill.amount)}</strong><span className={`badge ${!bill.active ? 'badge-gray' : status?.remaining === 0 ? 'badge-green' : 'badge-amber'}`}>{!bill.active ? 'Paused' : status?.remaining === 0 ? 'Matched' : 'Unmatched'}</span></div><div className="card-actions">{status && status.remaining > 0 && <button className="btn btn-secondary btn-small" disabled={busy} onClick={() => setConfirmation({ title: `Record ${bill.name} as paid?`, detail: `Add a ${money(status.remaining)} expense dated ${status.dueDate}. This records a payment you have already made; it does not move money.`, action: () => { const next = structuredClone(current.current!); next.transactions.unshift({ id: crypto.randomUUID(), type: 'expense', amount: status.remaining, category: bill.category, description: `${bill.name} bill payment`, date: status.dueDate, createdAt: new Date().toISOString() }); return save(next, 'Bill payment recorded', `${bill.name}: ${money(status.remaining)}`); } })}>Record paid</button>}<button className="icon-button" disabled={busy} aria-label={`Edit ${bill.name}`} onClick={() => openEditor('bill', { ...bill })}><Pencil size={16} /></button><button className="icon-button" disabled={busy} aria-label={`Delete ${bill.name}`} onClick={() => remove('bills', bill.id, 'bill')}><Trash2 size={16} /></button></div></div>; })}</div>{!state.bills.length && empty('Stay ahead of regular bills', 'Add rent, internet or monthly subscriptions.', <button className="btn btn-primary" onClick={() => openEditor('bill')}>Add your first bill</button>)}</section><p className="data-note">Matches use bill names, categories and recorded payments. Confirm actual payment status if records are incomplete. Days beyond the month&#39;s end use its final day.</p></>}
    {page === 'Money review' && <div className="review-layout"><div className="review-main"><section className="panel review-hero"><div className="agent-mark"><Sparkles size={24} /></div><div className="panel-header" style={{ padding: 0 }}><div><h2 className="panel-title">Ask about your money</h2><p className="review-text">Ask about a spending category, an upcoming bill, or how much room is left in your budget.</p></div><span className={`badge ${liveReviewAvailable ? 'badge-green' : 'badge-gray'}`}>{liveReviewAvailable ? 'Live AI available' : 'Guided checks'}</span></div>{hasGmailEntries && <p className="field-help">Guided checks include your Gmail imports and run without an external model.</p>}<form onSubmit={(e) => { e.preventDefault(); runReview(); }}><label className="field"><span className="label">What would you like to understand?</span><textarea className="textarea" rows={3} maxLength={1500} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Why did my spending change this month?" /></label><div className="suggestion-row">{['Review my month', 'What changed in my spending?', 'Check my recurring bills'].map((prompt) => <button className="mini-pill" type="button" disabled={busy} key={prompt} onClick={() => setQuestion(prompt)}>{prompt}</button>)}</div>{mode === 'personal' && liveReviewAvailable && <label className="check-label"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I agree to send relevant financial records and my question to the configured AI provider for this review.</label>}<div className="panel-actions" style={{ marginTop: 18 }}><button className="btn btn-primary" disabled={busy || (mode === 'personal' && liveReviewAvailable && !consent)}>{reviewing ? <LoaderCircle size={17} className="spinner" /> : <Sparkles size={17} />}{reviewing ? 'Investigating your records…' : 'Run money review'}</button><small>{monthLabel(month)} · {mode === 'demo' ? 'Fictional data' : 'Personal records'}</small></div></form></section>{reviewing && <section className="panel review-result"><div className="panel-actions"><LoaderCircle className="spinner" size={22} /><h3>Reviewing your records</h3></div><p className="review-text">Checking category totals, budgets and bills.</p></section>}{review && <section className="panel review-result"><div className="panel-header" style={{ padding: '0 0 20px' }}><div><span className="badge badge-green">{review.mode === 'live' ? 'AI review completed' : 'Rules-based guided review'}</span><h2 className="panel-title" style={{ marginTop: 12 }}>Here&#39;s what stands out.</h2></div><button className="btn btn-secondary btn-small" onClick={() => download(`finch-review-${month}.txt`, `Finch money review — ${month}\nMode: ${review.mode}\n\n${review.answer}\n\nEvidence trail\n${review.steps.map((s) => `${s.name}: ${s.detail}`).join('\n')}`)}><Download size={15} /> Save review</button></div><ReviewAnswer answer={review.answer} /><p className="data-note">AI explanations can be mistaken. Check transaction evidence before updating your plan.</p><button className="btn btn-secondary" onClick={() => navigate('Budgets')}>Review my budgets</button></section>}<section className="panel"><div className="panel-header"><div><h2 className="panel-title">Ledger checks</h2><p className="panel-subtitle">Findings from your recorded transactions</p></div><span className="badge badge-gray">{checks.findings.length} findings</span></div><div className="findings-list">{checks.findings.map((f) => <article className={`finding finding-${f.severity}`} key={f.id}><div className="finding-title">{f.severity === 'success' ? <CheckCircle2 size={18} /> : <CircleHelp size={18} />}<h3>{f.title}</h3></div><p className="finding-detail">{f.detail}</p>{f.transactionIds.length > 0 && <button className="evidence-link" onClick={() => setEvidence(f)}>See {f.transactionIds.length} linked transaction{f.transactionIds.length > 1 ? 's' : ''}</button>}</article>)}</div>{!checks.findings.length && empty('Add a little context', 'A few transactions are all you need to start a review.')}</section></div><aside className="review-aside"><section className="panel review-context"><div className="review-context-heading"><span className="agent-mark"><ShieldCheck size={19} aria-hidden="true" /></span><h3>Review context</h3></div><p className="review-text">Read-only analysis of your recorded finances.</p><div className="settings-row"><span>Workspace</span><strong>{title(mode)}</strong></div><div className="settings-row"><span>Period</span><strong>{monthLabel(month)}</strong></div><div className="settings-row"><span>Records</span><strong>{monthTransactions.length}</strong></div></section><section className="panel review-context"><h3>Investigation trail</h3><p className="panel-subtitle">Tools used in the completed review</p>{review ? <ol className="trace-list">{review.steps.map((s, i) => <li className="trace-item" key={`${s.name}-${i}`}><span className="trace-number">{i + 1}</span><div><strong>{s.name.replaceAll('_', ' ')}</strong><p>{s.detail}</p></div></li>)}</ol> : <p className="review-text">Run a review to see the steps Finch took and the evidence it checked.</p>}</section></aside></div>}
    {page === 'Savings goals' && <><div className="section-grid">{state.goals.map((g) => <section className="panel goal-card" key={g.id}><div className="budget-top"><span className="goal-icon"><Target size={24} /></span><div className="card-actions"><button className="icon-button" disabled={busy} aria-label={`Edit ${g.name}`} onClick={() => openEditor('goal', { ...g })}><Pencil size={16} /></button><button className="icon-button" disabled={busy} aria-label={`Delete ${g.name}`} onClick={() => remove('goals', g.id, 'goal')}><Trash2 size={16} /></button></div></div><h2>{g.name}</h2><div className="goal-numbers"><strong>{money(g.saved)}</strong><span>of {money(g.target)}</span></div>{progress(g.saved, g.target)}<div className="goal-meta"><span>{Math.round(g.saved / g.target * 100)}% of the way there</span><strong>{money(Math.max(0, g.target - g.saved))} to go</strong></div><button className="btn btn-secondary" disabled={busy} onClick={() => openEditor('goal', { ...g })}>Update progress</button></section>)}</div>{!state.goals.length && <section className="panel">{empty('Something worth saving for', 'Give your next milestone a name and a target.', <button className="btn btn-primary" onClick={() => openEditor('goal')}>Create a goal</button>)}</section>}<p className="data-note">Goal progress is tracked separately. Updating a goal does not transfer money or change your recorded balance.</p></>}
    {page === 'Settings' && <div className="settings-grid"><section className="panel settings-card"><h2>Workspace & privacy</h2><p className="review-text">{mode === 'demo' ? 'Demo changes stay in this browser. Starting transactions are fictional. Switch to My workspace to track your own money privately.' : 'Personal records are stored in a private workspace tied to your Finch account, separate from the public demo.'}</p><div className="settings-row"><span>Workspace</span><span className="badge badge-green">{title(mode)}</span></div><div className="settings-row"><span>Currency</span><strong>Indian rupee · INR</strong></div><div className="settings-row"><span>Opening balance</span><strong>{money(state.openingBalance)}</strong><button className="btn btn-secondary btn-small" disabled={busy} onClick={() => openEditor('opening')}>Edit</button></div><p className="field-help">Combined starting balance before your earliest recorded transaction.</p><button className="btn btn-secondary" disabled={busy || !accountChecked} onClick={() => switchWorkspace(mode === 'demo' ? 'personal' : 'demo')}>{mode === 'demo' ? user ? 'Open my personal workspace' : 'Sign in for a personal workspace' : 'Explore the demo'}</button>{user && <button className="footer-link text-button" disabled={busy} onClick={signOut}><LogOut size={15} /> Sign out of {user.username || user.email}</button>}</section><section className="panel settings-card"><h2>Bring your data. Take it with you.</h2><p className="review-text">Import transactions from a CSV, or keep a complete JSON backup.</p><div className="settings-row"><div><strong>Import transactions</strong><p className="field-help">Preview valid rows and duplicate matches.</p></div><button className="btn btn-secondary btn-small" disabled={busy} onClick={() => csvInput.current?.click()}><FileUp size={15} /> Import CSV</button></div><div className="settings-row"><div><strong>CSV template</strong><p className="field-help">Positive amounts with an explicit type.</p></div><button className="btn btn-ghost btn-small" onClick={() => download('finch-import-template.csv', 'Date,Type,Category,Amount,Description\n2026-11-01,expense,food,250.00,Lunch\n2026-11-01,income,salary,35000.00,Monthly income', 'text/csv')}>Download</button></div><div className="settings-row"><strong>All transactions</strong><button className="btn btn-secondary btn-small" onClick={() => download('finch-transactions.csv', exportCSV(state.transactions), 'text/csv;charset=utf-8')}><Download size={15} /> CSV</button></div><div className="settings-row"><strong>Full workspace backup</strong><button className="btn btn-secondary btn-small" onClick={() => download(`finch-${mode}-backup.json`, JSON.stringify({ format: 'finch-v1', exportedAt: new Date().toISOString(), state }, null, 2), 'application/json')}><Download size={15} /> JSON</button></div><div className="settings-row"><strong>Restore a backup</strong><button className="btn btn-secondary btn-small" disabled={busy} onClick={() => backupInput.current?.click()}>Choose file</button></div></section><section className="panel settings-card"><h2>Activity history</h2><p className="review-text">Changes made in this workspace.</p><div className="audit-list">{state.audit.slice(0, 12).map((a) => <div className="audit-item" key={a.id}><CheckCircle2 size={16} /><div><strong>{a.action}</strong><p>{a.detail}</p><small>{new Date(a.date).toLocaleString('en-IN')}</small></div></div>)}{!state.audit.length && <p className="field-help">Your saved changes will appear here.</p>}</div></section><section className="panel settings-card"><h2>A fresh start</h2><p className="review-text">{mode === 'demo' ? 'Restore the original fictional dataset whenever you want to explore again.' : 'Delete all transactions, budgets, bills, goals and previous activity from your personal workspace.'}</p><button className="btn btn-danger" disabled={busy} onClick={() => setConfirmation({ title: mode === 'demo' ? 'Reset the demo?' : 'Delete all personal records?', detail: mode === 'demo' ? 'Demo edits will be replaced with fictional data. Your personal workspace is unaffected.' : 'This cannot be undone here. Download a JSON backup first if you want to keep a copy.', action: () => save(mode === 'demo' ? seedState() : emptyState(), mode === 'demo' ? 'Demo reset' : 'Personal data deleted') })}>{mode === 'demo' ? <RefreshCw size={16} /> : <Trash2 size={16} />}{mode === 'demo' ? 'Reset demo data' : 'Delete my personal data'}</button><div className="privacy-note"><ShieldCheck size={20} /><p>Finch is a personal budgeting demo. It never connects to your bank or initiates payments.</p></div></section></div>}
    <footer className="page-footer"><span>{mode === 'demo' ? 'Fictional demo · saved in this browser' : 'Personal workspace · saved to your account'} · INR</span></footer></main>
    <input ref={csvInput} type="file" accept=".csv,text/csv" hidden onChange={(e) => { fileImport(e.target.files?.[0]); e.target.value = ''; }} /><input ref={backupInput} type="file" accept=".json,application/json" hidden onChange={(e) => { restore(e.target.files?.[0]); e.target.value = ''; }} />
    {authMode && <Modal title={authMode === 'register' ? 'Make this space yours.' : 'Welcome back.'} onClose={() => !authBusy && setAuthMode(null)}><form onSubmit={submitAuth}><p className="review-text auth-intro">{authMode === 'register' ? 'Create a Finch account to keep your expenses, budgets and goals together.' : 'Sign in to your private finance workspace.'}</p><div className="auth-switch"><button type="button" className={authMode === 'login' ? 'active' : ''} disabled={authBusy} onClick={() => { setAuthMode('login'); setAuthError(''); }}>Sign in</button><button type="button" className={authMode === 'register' ? 'active' : ''} disabled={authBusy} onClick={() => { setAuthMode('register'); setAuthError(''); }}>Create account</button></div>{!storageConfigured && <p className="error-banner">Personal accounts are not available on this deployment yet. You can still explore the demo and export your records.</p>}<div className="form-grid"><label className="field field-full"><span className="label">Username</span><input className="input" required minLength={3} maxLength={32} pattern="[a-zA-Z0-9_-]{3,32}" autoComplete="username" value={authUsername} onChange={(e) => setAuthUsername(e.target.value)} placeholder="Your username" /><span className="field-help">3–32 letters, numbers, underscores or hyphens.</span></label>{authMode === 'register' && <label className="field field-full"><span className="label">Your name</span><input className="input" maxLength={60} autoComplete="name" value={authName} onChange={(e) => setAuthName(e.target.value)} placeholder="How should we call you?" /></label>}<label className="field field-full"><span className="label">Password</span><input className="input" type="password" required minLength={authMode === 'register' ? 12 : 1} maxLength={128} autoComplete={authMode === 'register' ? 'new-password' : 'current-password'} value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} placeholder={authMode === 'register' ? 'At least 12 characters' : 'Your password'} /></label></div>{authMode === 'register' && <p className="privacy-note">Keep your password somewhere safe. This demo has no password recovery. You can export a backup of your records in Settings.</p>}{authError && <p role="alert" className="error-banner">{authError}</p>}<div className="modal-footer"><button className="btn btn-secondary" type="button" disabled={authBusy} onClick={() => setAuthMode(null)}>Back to demo</button><button className="btn btn-primary" type="submit" disabled={authBusy || !storageConfigured}>{authBusy ? 'Opening your workspace…' : authMode === 'register' ? 'Create my workspace' : 'Sign in'}</button></div></form></Modal>}
    {toast && <div role={toast.error ? 'alert' : 'status'} className={`toast ${toast.error ? 'toast-error' : ''}`}>{toast.error ? <CircleHelp size={19} /> : <CheckCircle2 size={19} />}<span>{toast.text}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={17} /></button></div>}
    {editor && <Modal title={`${editor.id || editor.kind === 'opening' ? 'Edit' : 'Add'} ${editor.kind === 'opening' ? 'opening balance' : editor.kind}`} onClose={() => !lock.current && setEditor(null)}><form onSubmit={submitEditor}><div className="form-grid">{editor.kind === 'transaction' && <>{select('type', 'Transaction type', ['expense', 'income', 'transfer', 'refund'])}{field('amount', 'Amount (₹)')}{field('description', 'Description', 'text', true)}{select('category', 'Category', CATEGORIES)}{field('date', 'Date', 'date')}{editor.values.type === 'transfer' && <p className="field-help field-full">Transfers move money between accounts you track together and do not change the combined balance.</p>}</>}{editor.kind === 'budget' && <>{select('category', 'Category', CATEGORIES.filter((c) => !['salary', 'freelance'].includes(c)))}{field('limit', 'Monthly limit (₹)')}<p className="field-help field-full">One budget per category. Applies across all months.</p></>}{editor.kind === 'bill' && <>{field('name', 'Merchant or bill name', 'text', true)}{field('amount', 'Monthly amount (₹)')}{field('day', 'Day of month', 'number')}{select('category', 'Category', CATEGORIES.filter((c) => !['salary', 'freelance'].includes(c)))}{select('active', 'Schedule status', ['true', 'false'])}<p className="field-help field-full">Use a merchant name found in your transaction descriptions. Confirmed schedules repeat monthly.</p></>}{editor.kind === 'goal' && <>{field('name', 'What are you saving for?', 'text', true)}{field('target', 'Target amount (₹)')}{field('saved', 'Already saved (₹)')}<p className="field-help field-full">Goal progress is separate from your transaction balance.</p></>}{editor.kind === 'opening' && <>{field('openingBalance', 'Combined opening balance (₹)', 'text', true)}<p className="field-help field-full">Money you had before your earliest recorded transaction.</p></>}</div>{formError && <p role="alert" className="error-banner">{formError}</p>}<div className="modal-footer"><button className="btn btn-secondary" type="button" disabled={saving} onClick={() => setEditor(null)}>Cancel</button><button className="btn btn-primary" type="submit" disabled={saving}>{saving ? <LoaderCircle size={16} className="spinner" /> : <Check size={16} />} Save {editor.kind === 'opening' ? 'balance' : editor.kind}</button></div></form></Modal>}
    {gmailImport && gmailAvailable && <GmailImport clientId={GMAIL_CLIENT_ID} initialMonth={month} transactions={state.transactions} saving={saving} onClose={() => !saving && setGmailImport(false)} onImport={importGmailEntries} />}
    {csvImport && <Modal title="Review your CSV import" onClose={() => !saving && setCSVImport(null)} footer={<><button className="btn btn-secondary" disabled={saving} onClick={() => setCSVImport(null)}>Cancel</button><button className="btn btn-primary" disabled={busy || !csvImport.transactions.length} onClick={async () => { const merged = mergeImported(state.transactions, csvImport.transactions); if (await save({ ...state, transactions: merged.transactions }, 'CSV imported', `${merged.transactions.length - state.transactions.length} added; ${merged.duplicates} duplicates skipped; ${csvImport.errors.length} invalid rows rejected.`)) setCSVImport(null); }}>Import {mergeImported(state.transactions, csvImport.transactions).transactions.length - state.transactions.length} new rows</button></>}><p className="review-text">{csvImport.transactions.length} valid rows. {mergeImported(state.transactions, csvImport.transactions).duplicates} possible duplicates will be skipped. {csvImport.errors.length} invalid rows will not be imported.</p><p className="field-help">Duplicate matching uses ID, or the same date, type, amount and merchant. Identical genuine purchases can be skipped; add those manually.</p>{csvImport.errors.length > 0 && <div className="error-banner"><strong>Rows needing attention</strong><ul>{csvImport.errors.slice(0, 12).map((error, i) => <li key={i}>{error}</li>)}</ul>{csvImport.errors.length > 12 && <p>And {csvImport.errors.length - 12} more invalid rows.</p>}</div>}<div className="csv-preview">{transactionTable(csvImport.transactions.slice(0, 6), true)}</div></Modal>}
    {confirmation && <Modal title={confirmation.title} onClose={() => !saving && setConfirmation(null)} footer={<><button className="btn btn-secondary" disabled={saving} onClick={() => setConfirmation(null)}>Cancel</button><button className="btn btn-primary" disabled={saving} onClick={async () => { if (await confirmation.action()) setConfirmation(null); }}>{saving ? 'Saving…' : 'Confirm'}</button></>}><p className="review-text">{confirmation.detail}</p></Modal>}
    {evidence && <Modal title={evidence.title} onClose={() => setEvidence(null)}><p className="review-text">{evidence.detail}</p>{transactionTable(state.transactions.filter((t) => evidence.transactionIds.includes(t.id)), true)}</Modal>}
  </div>;
}




