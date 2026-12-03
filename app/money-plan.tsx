import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUp, ArrowUpRight, CalendarDays, Check, ChevronLeft, ListChecks, LoaderCircle, Plane, Plus, ScanLine, ShieldCheck, Sparkles, Target, Wallet } from 'lucide-react';
import { applyLedgerDraft, parseLedgerTurn, type LedgerTurnDraft } from '@/lib/chat-ledger';
import { answerLedgerQuestion } from '@/lib/chat-insights';
import { ReviewAnswer } from './review-answer';
import { money, normalizeDescription, type FinanceState, type Finding, type PlanProfile } from '@/lib/finance';
import { applyMoneyPlan, buildMoneyPlan, draftCashFlow, planActionFinding, type MoneyPlan, type PlanAction } from '@/lib/money-plan';
import { interpretPlanReply, nextPlanQuestion, PRIORITY_LABELS, type PlanQuestion } from '@/lib/plan-intake';
import { advancePurposeBudget, purposeBudgetBreakdown, purposeBudgetPrompt, startPurposeBudget, type PurposeBudget } from '@/lib/chat-purpose';
import { Modal } from './modal';

type Props = {
  state: FinanceState;
  mode: 'demo' | 'personal';
  asOf: string;
  today: string;
  visible: boolean;
  canUseAI: boolean;
  busy: boolean;
  onSave: (next: FinanceState, action: string, detail: string) => Promise<boolean>;
  onEvidence: (finding: Finding) => void;
  onTransactions: () => void;
};
type ChatReply = { id: number; actor: 'finch' | 'user'; text: string; evidence?: Finding; markdown?: boolean };
const title = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const period = (value: string, short = false) => new Date(`${value}-01T12:00:00Z`).toLocaleDateString('en', { month: short ? 'short' : 'long', year: 'numeric', timeZone: 'UTC' });

function questionText(question: PlanQuestion, profile: PlanProfile, typicalIncome: number | null, display: (value: number) => string) {
  switch (question) {
    case 'priority': return { title: 'What would you like your money to do next?', detail: 'Tell Finch what you want to change or choose a starting point below.' };
    case 'goal': return { title: 'What are you saving for?', detail: 'Name a goal. If you have an amount or a deadline in mind, include it in the same answer.' };
    case 'target': return profile.goalTarget
      ? { title: `When would you like to reach ${profile.goalName}?`, detail: 'A month and year or a time frame gives Finch enough information to work out a monthly pace.' }
      : { title: 'How much would you like to save, and by when?', detail: 'An approximate target is enough to draft a plan. You can decide later.' };
    case 'income': return typicalIncome === null
      ? { title: 'What take-home income should this plan use?', detail: 'There is no recent completed month with recorded income. Share a typical monthly amount or continue with a spending-only draft.' }
      : { title: 'Is your recorded income a good starting point?', detail: `The median from your recent recorded months is ${display(typicalIncome)}. Use a low month if your income varies.` };
    case 'protect': return { title: 'Which spending would you like to protect?', detail: 'Keep room for the things that matter to you. Finch already keeps housing, health, education, food, and transport out of suggested cuts.' };
  }
}

function PlanningContext({ plan, profile, display }: { plan: MoneyPlan; profile: PlanProfile; display: (value: number) => string }) {
  return <aside className="panel planning-context">
    <div className="planning-context-title"><span className="agent-mark"><ListChecks size={18} aria-hidden="true" /></span><h2>Your starting point</h2></div>
    <dl className="planning-context-details">
      <div><dt>Planning month</dt><dd>{period(plan.month)}</dd></div>
      <div><dt>Ledger evidence</dt><dd>{plan.transactionCount} {plan.transactionCount === 1 ? 'record' : 'records'}</dd></div>
      <div><dt>Spending history</dt><dd>{plan.spendingMonths ? `${plan.spendingMonths} completed ${plan.spendingMonths === 1 ? 'month' : 'months'}` : 'No completed months'}</dd></div>
      <div><dt>Regular bills</dt><dd>{plan.bills.length} confirmed</dd></div>
    </dl>
    {plan.topCategories.length > 0 && <div className="planning-context-section"><h3>{plan.spendingMonths ? 'Leading spending categories' : 'Spending recorded so far'}</h3><ul className="planning-category-list">
      {plan.topCategories.map(category => <li key={category.category}><span>{title(category.category)}</span><strong>{display(category.amount)}</strong></li>)}
    </ul></div>}
    {profile.priority && <div className="planning-context-section"><h3>What you told Finch</h3><ul className="planning-preferences">
      <li>{PRIORITY_LABELS[profile.priority]}</li>
      {profile.goalName && <li>{profile.goalName}{profile.goalTarget ? ` · ${display(profile.goalTarget)}` : ''}</li>}
      {profile.goalMonth && <li>Target month {period(profile.goalMonth)}</li>}
      {profile.incomeMode === 'entered' && profile.monthlyIncome !== undefined && <li>Monthly income {display(profile.monthlyIncome)}</li>}
      {profile.incomeMode === 'variable' && <li>Plan around a low-income month</li>}
      {Boolean(profile.protectedCategories?.length) && <li>Protect {profile.protectedCategories!.map(title).join(', ')}</li>}
    </ul></div>}
  </aside>;
}

const actionSections = [
  { key: 'budget', label: 'Category budgets', icon: Wallet }, { key: 'goal', label: 'Savings goal', icon: Target },
  { key: 'bill', label: 'Possible recurring bills', icon: CalendarDays }, { key: 'category', label: 'Transaction categories', icon: ListChecks },
] as const;
const focusedAction = { budget: 'budget', saving: 'goal', bills: 'bill', transactions: 'category' } as const;
const answerLabels: Record<PlanQuestion, string> = { priority: 'Priority', goal: 'Goal name', target: 'Goal amount or date', income: 'Monthly income', protect: 'Spending to protect' };

function actionText(action: PlanAction, display: (value: number) => string) {
  switch (action.kind) {
    case 'budget': return { title: title(action.category), value: `${display(action.limit)} / month`, detail: action.previous !== null
      ? `Current limit ${display(action.previous)}. This draft reduces spending in a flexible category.`
      : action.flexible ? `Usually ${display(action.usual)}. The draft leaves room for your priority.`
      : action.usual ? `Based on ${display(action.usual)} in typical recorded spending and known commitments.` : 'Based on recorded spending or confirmed bills.' };
    case 'goal': return { title: action.goal.name, value: display(action.goal.target), detail: action.goal.targetMonth ? `${action.existingId ? 'Update target' : 'Create a savings goal'} for ${period(action.goal.targetMonth)}.` : `${action.existingId ? 'Update' : 'Create'} this savings goal.` };
    case 'bill': return { title: action.bill.name, value: `${display(action.bill.amount)} / month`, detail: `Similar payments in 3 consecutive months, around day ${action.bill.day}. Confirm the schedule before adding it.` };
    case 'category': return { title: action.entry.description, value: title(action.category), detail: `Recorded as Other on ${action.entry.date}. Earlier payments to the same merchant used this category.` };
  }
}

function PlanDraft({ plan, profile, selected, display, busy, onToggle, onEdit, onSave, onEvidence, onTransactions }: {
  plan: MoneyPlan; profile: PlanProfile; selected: ReadonlySet<string>; display: (value: number) => string; busy: boolean;
  onToggle: (id: string) => void; onEdit: () => void; onSave: () => void; onEvidence: Props['onEvidence']; onTransactions: Props['onTransactions'];
}) {
  const cash = draftCashFlow(plan, selected);
  const priority = profile.priority ?? 'budget';
  const goal = plan.goal;
  const headline = {
    budget: 'A monthly plan based on your ledger', saving: goal ? `Make room for ${goal.name}` : 'Make room for your next goal',
    bills: 'Plan around your regular payments', transactions: 'Start with the spending Finch can explain',
  }[priority];
  const sections = [...actionSections].sort((a, b) => Number(b.key === focusedAction[priority]) - Number(a.key === focusedAction[priority]));
  const goalGap = goal?.monthly && cash.headroom != null ? Math.max(0, goal.monthly - cash.headroom) : null;
  const savedCount = plan.actions.filter(action => selected.has(action.id)).length;
  const budgetHighlights = plan.rows.flatMap(row => {
    const limit = cash.limits.get(row.category) ?? row.previous;
    const recorded = Math.max(0, plan.observedReference.get(row.category) ?? 0);
    return limit === null ? [] : [{ category: row.category, limit, recorded, over: Math.max(0, recorded - limit) }];
  }).sort((a, b) => b.over - a.over || b.recorded - a.recorded).slice(0, 4);

  const evidence = <section className="panel planning-evidence">
    <div className="planning-context-title"><span className="agent-mark"><CalendarDays size={18} aria-hidden="true" /></span><h2>Regular payments and transaction evidence</h2></div>
    {plan.bills.length > 0 && <div className="planning-context-section"><h3>Confirmed bills this month</h3><ul className="planning-category-list">
      {plan.bills.slice(0, 5).map(bill => <li key={bill.id}><span>{bill.name} <small>Day {Number(bill.dueDate.slice(8))}</small></span><strong>{display(bill.amount)}</strong></li>)}
    </ul></div>}
    {plan.findings.length > 0 && <div className="planning-context-section"><h3>What stands out in {period(plan.referenceMonth, true)}</h3><ul className="planning-findings">
      {plan.findings.map(finding => <li key={finding.id}><strong>{finding.title}</strong><p>{finding.detail}</p>
        {finding.transactionIds.length > 0 && <button className="evidence-link" onClick={() => onEvidence(finding)}>See transactions <ArrowRight size={13} /></button>}
      </li>)}
    </ul></div>}
    {plan.habits.length > 0 && <div className="planning-context-section"><h3>Spending habits in {period(plan.referenceMonth, true)}</h3><ul className="planning-findings">
      {plan.habits.map(habit => {
        const detail = `${display(habit.total)} across ${habit.purchaseCount} recorded payments, after matching refunds in these records.`;
        return <li key={habit.title}><strong>{habit.title}</strong><p>{detail}</p><button className="evidence-link" onClick={() => onEvidence({
          id: habit.title, title: habit.title, detail, severity: 'info', transactionIds: habit.ids,
        })}>See transactions <ArrowRight size={13} /></button></li>;
      })}
    </ul></div>}
    {!plan.bills.length && !plan.findings.length && !plan.habits.length && <p className="review-text">Payment patterns will appear here as the ledger grows.</p>}
    <button className="btn btn-ghost btn-small" onClick={onTransactions}>View transactions <ArrowRight size={15} /></button>
  </section>;

  return <div className="planning-results">
    <section className="panel planning-draft-top">
      <div className="planning-draft-heading"><div><p className="panel-subtitle">Draft for {period(plan.month)}</p><h2>{headline}</h2></div>
        <button className="btn btn-secondary btn-small" onClick={onEdit}><ChevronLeft size={15} aria-hidden="true" /> Update answers</button>
      </div>
      <dl className="planning-metrics"><div><dt>Monthly income</dt><dd>{plan.income === null ? 'Unknown' : display(plan.income)}</dd></div>
        <div><dt>{plan.spendingMonths ? 'Planned spending' : 'Spending recorded so far'}</dt><dd>{display(plan.spendingMonths ? cash.spending : plan.recordedThisMonth)}</dd></div>
        <div><dt>{cash.headroom !== null && cash.headroom < 0 ? 'Planned shortfall' : 'Room after spending'}</dt><dd className={cash.headroom !== null && cash.headroom < 0 ? 'planning-negative' : undefined}>{cash.headroom === null ? 'Needs more data' : display(Math.abs(cash.headroom))}</dd></div>
      </dl>
      <p className="field-help">{plan.canEstimate ? 'An estimate from recent records, known bills and the limits selected below. Check for expenses outside Finch.' : plan.spendingMonths ? 'Add a monthly income figure to estimate room for savings.' : 'Finch needs spending history from a completed month to estimate room for savings.'}</p>
      {goal && <div className="planning-goal"><span className="agent-mark"><Target size={18} aria-hidden="true" /></span><div><h3>{goal.name}</h3>
        <p>{goal.remaining === 0 ? 'You’ve reached your recorded target.' : goal.monthly === null ? `${display(goal.remaining)} left toward this goal. Choose a future target month for a monthly pace.` : `${display(goal.monthly)} a month through ${period(goal.targetMonth!)}.`}</p>
        {goalGap !== null && goalGap > 0 && <p className="planning-negative">This draft needs another {display(goalGap)} a month to cover spending and that saving pace. Try a later target month or review flexible limits below.</p>}
        {goal.ambiguous && <p>More than one saved goal has this name. Choose a distinct name to add a new goal.</p>}
      </div></div>}
    </section>
    {priority === 'budget' && budgetHighlights.length > 0 && <section className="panel planning-evidence">
      <div className="planning-context-title"><span className="agent-mark"><Wallet size={18} aria-hidden="true" /></span><h2>How your limits compare</h2></div>
      <p className="review-text">Spending in {period(plan.referenceMonth, true)} against your monthly limits, including selected draft changes.</p>
      <ul className="planning-limit-list">
        {budgetHighlights.map(row => <li key={row.category}>
          <div><strong>{title(row.category)}</strong><span>{display(row.recorded)} of {display(row.limit)}</span></div>
          <div className="progress-track" aria-hidden="true"><div className="progress-fill" style={{ width: `${Math.min(100, row.recorded / Math.max(row.limit, 1) * 100)}%`, background: row.over ? 'var(--danger)' : 'var(--brand)' }} /></div>
          {row.over > 0 && <p className="planning-negative">{display(row.over)} over this limit</p>}
        </li>)}
      </ul>
    </section>}
    {(priority === 'bills' || priority === 'transactions') && evidence}
    <section className="panel planning-approvals">
      <div className="planning-context-title"><span className="agent-mark"><ShieldCheck size={18} aria-hidden="true" /></span><h2>Review your changes</h2></div>
      {plan.actions.length > 0 ? sections.map(({ key, label, icon: Icon }) => {
        const actions = plan.actions.filter(action => action.kind === key);
        return actions.length ? <div className="planning-action-group" key={key}>
          <h3><Icon size={16} aria-hidden="true" />{label}</h3>
          <ul>{actions.map(action => {
            const row = actionText(action, display);
            return <li key={action.id}><label className="planning-action-row">
              <input type="checkbox" checked={selected.has(action.id)} disabled={busy} onChange={() => onToggle(action.id)} />
              <span><strong>{row.title}</strong><small>{row.detail}</small></span><b>{row.value}</b>
            </label>{(action.kind === 'category' || action.kind === 'bill') && <button className="evidence-link planning-action-evidence" onClick={() => onEvidence(planActionFinding(action, row.detail))}>Check the evidence <ArrowRight size={13} /></button>}</li>;
          })}</ul>
        </div> : null;
      }) : <p className="review-text">You can save your planning preferences here. To set a specific limit right away, tell Finch the category and monthly amount in chat.</p>}
      <div className="planning-save">
        <p className="field-help">Finch saves your preferences and the changes you select. Budgets are recurring monthly limits.</p>
        <button className="btn btn-primary" disabled={busy} onClick={onSave}>{busy ? <LoaderCircle size={16} className="spinner" /> : <Check size={16} aria-hidden="true" />} {savedCount ? `Save plan and apply ${savedCount} ${savedCount === 1 ? 'change' : 'changes'}` : 'Save planning preferences'}</button>
      </div>
    </section>
    {priority !== 'bills' && priority !== 'transactions' && evidence}
  </div>;
}


const starterPrompts = [
  { label: 'Log an expense', detail: 'Add a recent purchase', request: 'Log an expense', icon: ScanLine },
  { label: 'Plan a trip budget', detail: 'Break down a travel budget', request: 'Help me plan a budget for travel', icon: Plane },
  { label: 'Plan monthly budgets', detail: 'Use your spending history', request: 'Plan my budgets', icon: Wallet },
];
const asksForPlan = (reply: string) => /^(?:please\s+)?(?:new plan|(?:start|create|build|make|draft)\s+(?:a |my |another )?(?:money |monthly |budget )?plan|plan (?:my money|my month|my budgets)|(?:help me )?plan (?:a budget|my budget|for\b)|(?:help me )?(?:set(?: up)?|make|suggest|recommend)\s+(?:my |some |monthly )?budgets)\b/i.test(reply)
  || /\b(?:want to|need to|help me)\s+save\b[^.!?]{0,90}\bfor\b/i.test(reply);
const asksForRead = (reply: string) => /^(?:how|what|where|which|when|why|show|check|review|compare|do i|can i afford|did i|tell me|am i|are my|is my|any bills|and)\b/i.test(reply);
const followUp = (reply: string) => /^(?:and\b|what about\b|how about\b|why\b|compare that\b|(?:this|last|next)\s+(?:month|week)\b)/i.test(reply);

export function MoneyPlanner({ state, mode, asOf, today, visible, canUseAI, busy, onSave, onEvidence, onTransactions }: Props) {
  const [profile, setProfile] = useState<PlanProfile>(() => state.planProfile ?? {});
  const [messages, setMessages] = useState<ChatReply[]>([]);
  const [planning, setPlanning] = useState(false);
  const [planPaused, setPlanPaused] = useState(false);
  const [skipped, setSkipped] = useState<ReadonlySet<PlanQuestion>>(() => new Set());
  const [editing, setEditing] = useState<PlanQuestion | null>(null);
  const [forcedDraft, setForcedDraft] = useState(false);
  const [ledgerDraft, setLedgerDraft] = useState<LedgerTurnDraft | null>(null);
  const [purposeDraft, setPurposeDraft] = useState<PurposeBudget | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [answer, setAnswer] = useState('');
  const [choices, setChoices] = useState<string[]>([]);
  const [aiConsent, setAIConsent] = useState(false);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState('');
  const request = useRef<AbortController | null>(null);
  const lastQuestion = useRef('');
  const readContext = useRef('');
  const textarea = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => () => request.current?.abort(), []);
  const plan = useMemo(() => buildMoneyPlan(state, profile, asOf), [state, profile, asOf]);
  const question = planning && !ledgerDraft && !purposeDraft ? editing ?? nextPlanQuestion(profile, skipped) : null;
  const showDraft = planning && !ledgerDraft && !purposeDraft && (forcedDraft || question === null);
  const activePrompt = question && !showDraft ? questionText(question, profile, plan.typicalIncome, value => money(value, state.currency)) : null;
  const purposePrompt = purposeDraft ? purposeBudgetPrompt(purposeDraft) : '';
  const purposeSplit = purposeDraft?.total === undefined ? [] : purposeBudgetBreakdown(purposeDraft);
  const showWelcome = !messages.length && !planning && !ledgerDraft && !purposeDraft;
  const locked = busy || reading;
  const display = (value: number) => money(value, state.currency);
  const selected = new Set(plan.actions.filter(action => selection[action.id] ?? (action.kind === 'goal' && !action.existingId || action.kind === 'budget' && action.previous === null)).map(action => action.id));

  useEffect(() => {
    const transcript = log.current;
    if (!visible || !transcript) return;
    const stageBox = stage.current?.getBoundingClientRect();
    if (showWelcome) transcript.scrollTop = 0;
    else if (stageBox && !reading) transcript.scrollTop += stageBox.top - transcript.getBoundingClientRect().top - 20;
    else if (tail.current) transcript.scrollTop = transcript.scrollHeight;
  }, [visible, messages, question, ledgerDraft, purposeDraft, showDraft, showWelcome, reading]);

  function addMessage(actor: ChatReply['actor'], text: string, evidence?: Finding, markdown = false) {
    setMessages(previous => [...previous.slice(-39), { id: (previous.at(-1)?.id ?? 0) + 1, actor, text, evidence, markdown }]);
  }

  function resetPlan(next: PlanProfile, displayDraft = false) {
    setProfile(next);
    setPlanning(true);
    setPlanPaused(false);
    setEditing(null);
    setSkipped(new Set());
    setChoices(next.protectedCategories ?? []);
    setSelection({});
    setLedgerDraft(null);
    setPurposeDraft(null);
    setForcedDraft(displayDraft);
    setNotice('');
  }

  function newPlan() {
    if (locked) return;
    // Salary assumptions and protections are reusable. A new plan starts with a fresh objective.
    const { incomeMode, monthlyIncome, protectedCategories } = state.planProfile ?? {};
    resetPlan({ incomeMode, monthlyIncome, protectedCategories });
    setAnswer('');
    addMessage('finch', 'Let’s start a new plan. Your saved budgets, bills and goals are still in the ledger.');
    textarea.current?.focus({ preventScroll: true });
  }

  function planReply(reply: string, next: PlanProfile, skipQuestion = false) {
    if (activePrompt) addMessage('finch', activePrompt.title);
    addMessage('user', reply);
    if (skipQuestion && question) setSkipped(previous => new Set([...previous, question]));
    setProfile(next);
    if (editing) {
      const missingGoal = next.priority === 'saving' && (!next.goalName || !next.goalTarget);
      setForcedDraft(!missingGoal || (editing !== 'goal' && editing !== 'priority'));
    }
    setEditing(null);
    setSelection({});
    setChoices(next.protectedCategories ?? []);
    setAnswer('');
  }

  function choose(label: string, fields: Partial<PlanProfile>, skipQuestion = false) {
    const next = { ...profile, ...fields };
    if (fields.incomeMode && fields.incomeMode !== 'entered') delete next.monthlyIncome;
    setNotice('');
    planReply(label, next, skipQuestion);
  }

  async function modelRequest(path: string, payload: object, timeout: number) {
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    try {
      const result = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]),
      });
      return result.ok ? await result.json() : null;
    } catch {
      return null;
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setReading(false);
    }
  }

  async function savePlan() {
    if (locked || !showDraft) return;
    try {
      const approved = plan.actions.filter(action => selected.has(action.id)).length;
      const detail = approved ? 'Applied ' + approved + (approved === 1 ? ' selected change.' : ' selected changes.') : 'Saved planning preferences.';
      if (await onSave(applyMoneyPlan(state, profile, plan, selected), 'Money plan saved', detail)) {
        setPlanning(false);
        setPlanPaused(false);
        setForcedDraft(false);
        setSelection({});
        setNotice('');
        addMessage('finch', approved ? 'Plan saved. ' + detail + ' You can ask a follow-up or start a new plan here.' : 'I saved your planning preferences. You can ask a follow-up or start a new plan here.');
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The plan could not be saved.');
    }
  }

  async function saveLedgerDraft() {
    if (locked || !ledgerDraft?.ready) return;
    try {
      const next = applyLedgerDraft(state, ledgerDraft);
      const label = { transaction: 'Transaction saved', budget: 'Budget saved', bill: 'Recurring bill saved', goal: 'Savings goal saved' }[ledgerDraft.kind];
      if (await onSave(next, label, 'Approved in Ask Finch.')) {
        setLedgerDraft(null);
        setNotice('');
        addMessage('finch', label + '. ' + (ledgerDraft.summary ?? 'It’s in your ledger.'));
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The draft could not be saved.');
    }
  }

  async function savePurposeGoal() {
    if (locked || !purposeDraft?.total || purposePrompt) return;
    const name = title(purposeDraft.purpose) + ' budget';
    if (state.goals.some(goal => normalizeDescription(goal.name) === normalizeDescription(name))) {
      setNotice('A goal named ' + name + ' is already saved. You can update it in Savings goals.');
      return;
    }
    const targetMonth = purposeDraft.timing
      ? interpretPlanReply('by ' + purposeDraft.timing, 'target', { priority: 'saving' }, state.currency, today.slice(0, 7)).goalMonth
      : undefined;
    const goal = { id: crypto.randomUUID(), name, target: purposeDraft.total, saved: 0, ...(targetMonth ? { targetMonth } : {}) };
    if (await onSave({ ...state, goals: [...state.goals, goal] }, 'Savings goal saved', name + ' from Ask Finch.')) {
      setPurposeDraft(null);
      addMessage('finch', name + ' is now in Savings goals with a target of ' + display(goal.target) + '.');
    }
  }

  async function send(value: string) {
    const reply = value.trim();
    if (!reply || locked || request.current) return;
    setAnswer('');
    setNotice('');
    if (purposeDraft?.total && /^(?:save (?:this |it )?(?:as )?(?:a )?(?:savings )?goal)[.!]?$/i.test(reply)) {
      addMessage('user', reply);
      await savePurposeGoal();
      return;
    }
    if (purposeDraft && /^(?:cancel|discard)(?: (?:this|the|my))?(?: budget| draft)?[.!]?$/i.test(reply)) {
      setPurposeDraft(null);
      addMessage('user', reply);
      addMessage('finch', 'Budget draft discarded.');
      return;
    }
    if (ledgerDraft?.ready && /^(?:save(?: it| draft| this)?|confirm|yes,? save it)[.!]?$/i.test(reply)) {
      addMessage('user', reply);
      await saveLedgerDraft();
      return;
    }
    if (showDraft && /^(?:save|apply|confirm)(?: this| the| my)? plan[.!]?$/i.test(reply)) {
      addMessage('user', reply);
      await savePlan();
      return;
    }
    if (ledgerDraft && /^(?:cancel|discard|skip)(?: (?:this|the|my))?(?: draft)?[.!]?$/i.test(reply)) {
      setLedgerDraft(null);
      addMessage('user', reply);
      addMessage('finch', 'Draft discarded. What would you like to do next?');
      return;
    }

    const scoped = startPurposeBudget(reply, state.currency);
    if (scoped) {
      if (planning) { setPlanning(false); setPlanPaused(true); }
      setLedgerDraft(null);
      setPurposeDraft(scoped);
      addMessage('user', reply);
      return;
    }
    const planRequest = asksForPlan(reply) && (!activePrompt || /^(?:please\s+)?(?:new plan|start (?:a |another )?(?:money )?plan)\b/i.test(reply));
    if (planRequest) {
      const { incomeMode, monthlyIncome, protectedCategories } = state.planProfile ?? {};
      const base = { incomeMode, monthlyIncome, protectedCategories };
      const draft = interpretPlanReply(reply, 'priority', base, state.currency, plan.month);
      resetPlan(draft);
      addMessage('user', reply);
      return;
    }
    const draft = !asksForRead(reply) ? parseLedgerTurn(reply, state, today, ledgerDraft ?? undefined) : null;
    if (purposeDraft && !asksForRead(reply) && !draft) {
      const updated = advancePurposeBudget(purposeDraft, reply);
      if (purposePrompt || JSON.stringify(updated) !== JSON.stringify(purposeDraft)) {
        if (purposePrompt) addMessage('finch', purposePrompt);
        addMessage('user', reply);
        setPurposeDraft(updated);
        return;
      }
    }
    if (draft) {
      setPurposeDraft(null);
      if (ledgerDraft && !ledgerDraft.ready && ledgerDraft.kind === draft.kind) addMessage('finch', ledgerDraft.prompt);
      setLedgerDraft(draft);
      addMessage('user', reply);
      return;
    }
    if (activePrompt && question && (!asksForRead(reply) || editing)) {
      let signals: unknown;
      if (canUseAI && aiConsent) {
        const result = await modelRequest('/api/plan/interpret', { mode, currency: state.currency, question, message: reply, consent: true }, 15_000);
        signals = result?.signals;
      }
      const next = interpretPlanReply(reply, question, profile, state.currency, plan.month, signals);
      planReply(reply, next);
      if (JSON.stringify(next) === JSON.stringify(profile)) {
        setForcedDraft(false);
        if (editing) setEditing(editing);
        addMessage('finch', 'I need a little more detail for that answer. You can also choose a quick reply.');
      }
      return;
    }

    if (planning) { setPlanning(false); setPlanPaused(true); }
    addMessage('user', reply);
    const recent = lastQuestion.current;
    const isFollowUp = Boolean(recent && followUp(reply));
    const guide = answerLedgerQuestion(reply, state, today, readContext.current || recent);
    if (guide) {
      readContext.current = guide.contextQuestion ?? reply;
      lastQuestion.current = isFollowUp ? recent : reply;
    }
    const useModel = canUseAI && aiConsent && (!guide || /^(?:why|how can|suggest|explain|help me understand)\b/i.test(reply));
    if (useModel) {
      const questionText = isFollowUp ? ('Earlier question: ' + recent + '\nFollow-up: ' + reply).slice(0, 1500) : reply;
      const result = await modelRequest('/api/review', {
        mode, month: (mode === 'demo' ? plan.referenceMonth : today.slice(0, 7)), question: questionText, consent: true,
        ...(mode === 'demo' ? { state } : {}),
      }, 95_000);
      if (result?.mode === 'live' && typeof result.answer === 'string') {
        lastQuestion.current = isFollowUp ? recent : reply;
        if (!guide && !isFollowUp) readContext.current = reply;
        addMessage('finch', result.answer, undefined, true);
        return;
      }
    }
    if (guide) {
      addMessage('finch', guide.answer, guide.evidence);
      return;
    }
    addMessage('finch', 'Try asking how much you spent in a category, what bills are due, or how much is left in a budget. To make a change, tell me what you’d like to log or set.');
  }

  return <section className="ask-finch" aria-label="Chat with Finch">
    <header className="chat-toolbar">
      <div className="chat-toolbar-title">
        <span className="finch-mark" aria-hidden="true" />
        <h1 className="chat-toolbar-name">Ask Finch</h1>
      </div>
      <div className="chat-toolbar-actions">
        <button type="button" className="chat-icon-button chat-context-toggle" title="Ledger context" aria-label="Ledger context" aria-haspopup="dialog" aria-expanded={contextOpen} onClick={() => setContextOpen(true)}><ListChecks size={18} aria-hidden="true" /></button>
        {planPaused ? <button type="button" className="btn btn-ghost btn-small" disabled={locked} onClick={() => { setPurposeDraft(null); setLedgerDraft(null); setPlanning(true); setPlanPaused(false); }}>Continue plan</button>
          : state.planProfile && <button type="button" className="btn btn-ghost btn-small" disabled={locked} onClick={() => resetPlan(state.planProfile!, true)}>Saved plan</button>}
        <button type="button" className="btn btn-secondary btn-small" disabled={locked} onClick={newPlan}><Plus size={16} aria-hidden="true" /> New plan</button>
      </div>
    </header>
    <div className="chat-log" ref={log} role="log" aria-label="Conversation" tabIndex={0}>
      <div className={'chat-thread' + (showWelcome ? ' chat-thread-empty' : '')}>
        {showWelcome && <div className="chat-empty">
          <div className="chat-empty-mark"><span className="finch-mark" aria-hidden="true" /></div>
          <h2>What’s on your mind?</h2>
          <p>Ask about your money, make a plan, or record a change.</p>
          <div className="chat-starters" role="group" aria-label="Suggested messages">
            {starterPrompts.map(({ request: prompt, label, detail, icon: Icon }) => <button key={prompt} type="button" className="chat-starter" disabled={locked} onClick={() => void send(prompt)}>
              <span className="chat-starter-icon"><Icon size={17} aria-hidden="true" /></span>
              <span><strong>{label}</strong><small>{detail}</small></span><ArrowUpRight size={15} aria-hidden="true" />
            </button>)}
            <button type="button" className="chat-starter" disabled={locked} onClick={() => void send(mode === 'demo' ? 'How much did I spend in ' + period(plan.referenceMonth) + '?' : 'How much did I spend this month?')}>
              <span className="chat-starter-icon"><ListChecks size={17} aria-hidden="true" /></span>
              <span><strong>Review my spending</strong><small>See where my money went</small></span><ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>
        </div>}
        {messages.map(item => <div className={'chat-message chat-' + item.actor} key={item.id}>
          {item.actor === 'finch' && <span className="chat-avatar finch-mark" aria-hidden="true" />}
          <div className="chat-content">
            <span className="sr-only">{item.actor === 'finch' ? 'Finch' : 'You'}. </span>
            {item.markdown ? <ReviewAnswer answer={item.text} /> : <p>{item.text}</p>}
            {item.evidence && <button className="evidence-link" onClick={() => onEvidence(item.evidence!)}>See transactions <ArrowRight size={13} aria-hidden="true" /></button>}
          </div>
        </div>)}
        {ledgerDraft && <div ref={stage} className="chat-message chat-finch">
          <span className="chat-avatar finch-mark" aria-hidden="true" />
          <div className="chat-content chat-action">
            <strong>{ledgerDraft.ready ? 'Review this draft' : ledgerDraft.kind === 'bill' ? 'Recurring bill draft' : title(ledgerDraft.kind) + ' draft'}</strong>
            <p>{ledgerDraft.ready && ledgerDraft.summary ? ledgerDraft.summary : ledgerDraft.prompt}</p>
            <div className="planning-options">
              {ledgerDraft.ready && <button className="btn btn-primary btn-small" disabled={locked} onClick={() => void saveLedgerDraft()}><Check size={15} aria-hidden="true" /> Save draft</button>}
              <button className="btn btn-ghost btn-small" disabled={locked} onClick={() => { setLedgerDraft(null); setNotice(''); addMessage('finch', 'Draft discarded.'); }}>Discard draft</button>
            </div>
          </div>
        </div>}
        {purposeDraft && <div ref={stage} className="chat-message chat-finch">
          <span className="chat-avatar finch-mark" aria-hidden="true" />
          <div className="chat-content chat-purpose-card" data-purpose-total={purposeDraft.total}>
            <div className="chat-purpose-heading">
              <div><span className="chat-purpose-kicker">Budget draft</span><h2>{title(purposeDraft.purpose)} budget</h2></div>
              {!purposePrompt && purposeDraft.total !== undefined && <strong>{display(purposeDraft.total)}</strong>}
            </div>
            {purposePrompt ? <p>{purposePrompt}</p> : <>
              {purposeDraft.timing && <p className="field-help">Timing · {/^\d{4}-\d{2}$/.test(purposeDraft.timing) ? period(purposeDraft.timing) : purposeDraft.timing}</p>}
              <p className="field-help">Suggested split of your total. Adjust it around the costs you expect.</p>
              <dl>{purposeSplit.map(item => <div key={item.label} data-purpose-amount={item.amount}><dt>{item.label}</dt><dd>{display(item.amount)}</dd></div>)}</dl>
            </>}
            <div className="planning-options">
              {!purposePrompt && <button type="button" className="btn btn-primary btn-small" disabled={locked} onClick={() => void savePurposeGoal()}><Target size={15} aria-hidden="true" /> Save as savings goal</button>}
              <button type="button" className="btn btn-ghost btn-small" disabled={locked} onClick={() => { setPurposeDraft(null); setNotice(''); addMessage('finch', 'Budget draft discarded.'); }}>Discard budget</button>
            </div>
          </div>
        </div>}
        {activePrompt && <div ref={stage} className="chat-interview">
          {editing && <div className="planning-edit-field">
            <label className="field"><span className="label">Answer to update</span><select className="select" value={editing} disabled={locked} onChange={event => { setEditing(event.target.value as PlanQuestion); setAnswer(''); }}>
              {Object.entries(answerLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label><button className="btn btn-ghost btn-small" disabled={locked} onClick={() => { setForcedDraft(true); setEditing(null); }}>Back to draft</button>
          </div>}
          <div className="chat-message chat-finch"><span className="chat-avatar finch-mark" aria-hidden="true" /><div className="chat-content"><strong id="planner-question">{activePrompt.title}</strong><p>{activePrompt.detail}</p></div></div>
          <div className="planning-options" role="group" aria-label="Planning replies">
            {question === 'priority' && Object.entries(PRIORITY_LABELS).map(([priority, label]) => <button type="button" className="btn btn-secondary btn-small" key={priority} disabled={locked} onClick={() => choose(label, { priority: priority as PlanProfile['priority'] })}>{label}</button>)}
            {question === 'goal' && state.goals.slice(0, 3).map(goal => <button type="button" className="btn btn-secondary btn-small" key={goal.id} disabled={locked} onClick={() => choose(goal.name, { goalName: goal.name, goalTarget: goal.target, goalMonth: goal.targetMonth })}>{goal.name}</button>)}
            {question === 'income' && plan.typicalIncome !== null && <>
              <button type="button" className="btn btn-secondary btn-small" disabled={locked} onClick={() => choose('Use recorded income', { incomeMode: 'recorded' })}>Use recorded income</button>
              <button type="button" className="btn btn-secondary btn-small" disabled={locked} onClick={() => choose('My income varies', { incomeMode: 'variable' })}>My income varies</button>
            </>}
            {question === 'protect' && <>
              {[...new Set([...plan.topCategories.map(row => row.category), ...plan.rows.filter(row => row.flexible && row.observed > 0).map(row => row.category), ...choices])].filter(category => category !== 'other').map(category => <button type="button" className="btn btn-secondary btn-small planning-chip" aria-pressed={choices.includes(category)} disabled={locked} key={category} onClick={() => setChoices(previous => previous.includes(category) ? previous.filter(value => value !== category) : [...previous, category])}>{title(category)}</button>)}
              <button type="button" className="btn btn-secondary btn-small" disabled={locked} onClick={() => choose(choices.length ? 'Protect ' + choices.map(title).join(', ') : 'Keep the essentials', { protectedCategories: choices })}>{choices.length ? 'Protect selected categories' : 'Keep the essentials'}</button>
            </>}
            {question !== 'priority' && question !== 'protect' && <button className="btn btn-ghost btn-small" type="button" disabled={locked} onClick={() => choose('Decide later', question === 'income' ? { incomeMode: 'unknown' } : {}, true)}>Decide later</button>}
            <button className="btn btn-ghost btn-small" type="button" disabled={locked} onClick={() => setForcedDraft(true)}>Draft from my ledger <ArrowRight size={15} aria-hidden="true" /></button>
          </div>
        </div>}
        {showDraft && <div ref={stage} className="chat-plan-preview"><PlanDraft {...{ plan, profile, selected, display, busy: locked, onEvidence, onTransactions }}
          onToggle={id => setSelection(previous => ({ ...previous, [id]: !selected.has(id) }))}
          onEdit={() => { setForcedDraft(false); setEditing('priority'); textarea.current?.focus({ preventScroll: true }); }} onSave={() => void savePlan()} /></div>}
        {reading && <div className="chat-message chat-finch chat-working" role="status"><span className="chat-avatar finch-mark" aria-hidden="true" /><span className="chat-content"><LoaderCircle size={16} className="spinner" aria-hidden="true" /> Working on your reply</span></div>}
        {notice && <div className="chat-status" role="alert">{notice}</div>}
        <div ref={tail} />
      </div>
    </div>
    <form className="chat-composer" onSubmit={event => { event.preventDefault(); void send(answer); }}>
      <div className="chat-entry">
        <textarea ref={textarea} aria-label="Message Finch" className="textarea" maxLength={500} rows={2} value={answer} disabled={locked} placeholder="Message Finch" onChange={event => setAnswer(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(answer); } }} />
        <div className="chat-entry-actions">
          {canUseAI ? <button type="button" className="chat-mode-toggle" disabled={locked} aria-pressed={aiConsent} aria-describedby="chat-mode-description" onClick={() => setAIConsent(previous => !previous)}><Sparkles size={14} aria-hidden="true" /> AI replies <span className="sr-only">via OpenRouter</span></button> : <span />}
          <button type="submit" className="btn btn-primary chat-send" aria-label="Send message" disabled={locked || !answer.trim()}><ArrowUp size={19} aria-hidden="true" /></button>
        </div>
      </div>
      <div className="chat-composer-footer">
        <span className="field-help" id="chat-mode-description">{canUseAI && aiConsent ? 'AI replies can send your question and relevant records to OpenRouter.' : 'You approve any changes to your ledger.'}</span>
      </div>
    </form>
    {contextOpen && visible && <Modal title="Ledger context" className="chat-context-drawer" onClose={() => setContextOpen(false)}><PlanningContext {...{ plan, profile, display }} /></Modal>}
  </section>;
}
