import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, CalendarDays, Check, ChevronLeft, CircleHelp, ListChecks, LoaderCircle, Send, ShieldCheck, Target, Wallet } from 'lucide-react';
import { money, type FinanceState, type Finding, type PlanProfile } from '@/lib/finance';
import { applyMoneyPlan, buildMoneyPlan, draftCashFlow, planActionFinding, type MoneyPlan, type PlanAction } from '@/lib/money-plan';
import { interpretPlanReply, nextPlanQuestion, PRIORITY_LABELS, type PlanQuestion } from '@/lib/plan-intake';

type Props = {
  state: FinanceState;
  mode: 'demo' | 'personal';
  asOf: string;
  canUseAI: boolean;
  busy: boolean;
  onSave: (next: FinanceState, changes: number) => Promise<boolean>;
  onEvidence: (finding: Finding) => void;
  onTransactions: () => void;
};
type Turn = { question: string; reply: string };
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

function PlanDraft({ plan, profile, selected, display, busy, saved, onToggle, onEdit, onSave, onEvidence, onTransactions }: {
  plan: MoneyPlan; profile: PlanProfile; selected: ReadonlySet<string>; display: (value: number) => string; busy: boolean; saved: boolean;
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
      <div className="planning-draft-heading"><div><p className="panel-subtitle">{saved ? 'Plan saved' : `Draft for ${period(plan.month)}`}</p><h2>{headline}</h2></div>
        <button className="btn btn-secondary btn-small" onClick={onEdit}><ChevronLeft size={15} aria-hidden="true" /> Update answers</button>
      </div>
      <dl className="planning-metrics"><div><dt>Monthly income</dt><dd>{plan.income === null ? 'Unknown' : display(plan.income)}</dd></div>
        <div><dt>Planned spending</dt><dd>{display(cash.spending)}</dd></div>
        <div><dt>{cash.headroom !== null && cash.headroom < 0 ? 'Planned shortfall' : 'Room after spending'}</dt><dd className={cash.headroom !== null && cash.headroom < 0 ? 'planning-negative' : undefined}>{cash.headroom === null ? 'Unknown' : display(Math.abs(cash.headroom))}</dd></div>
      </dl>
      <p className="field-help">{plan.canEstimate ? 'An estimate from recent records, known bills and the limits selected below. Check for expenses outside Finch.' : 'Income and completed spending history are needed to estimate room for savings. You can still review the draft changes.'}</p>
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
      }) : <p className="review-text">There are no ledger changes to apply. You can save your planning preferences for next time.</p>}
      <div className="planning-save">
        <p className="field-help">Finch saves your preferences and the changes you select. Budgets are recurring monthly limits.</p>
        <button className="btn btn-primary" disabled={busy} onClick={onSave}>{busy ? <LoaderCircle size={16} className="spinner" /> : <Check size={16} aria-hidden="true" />} {savedCount ? `Save plan and apply ${savedCount} ${savedCount === 1 ? 'change' : 'changes'}` : 'Save planning preferences'}</button>
      </div>
    </section>
    {priority !== 'bills' && priority !== 'transactions' && evidence}
  </div>;
}

export function MoneyPlanner({ state, mode, asOf, canUseAI, busy, onSave, onEvidence, onTransactions }: Props) {
  const [profile, setProfile] = useState<PlanProfile>(() => state.planProfile ?? {});
  const [turns, setTurns] = useState<Turn[]>([]);
  const [skipped, setSkipped] = useState<ReadonlySet<PlanQuestion>>(() => new Set());
  const [editing, setEditing] = useState<PlanQuestion | null>(null);
  const [forcedDraft, setForcedDraft] = useState(Boolean(state.planProfile));
  const [answer, setAnswer] = useState('');
  const [choices, setChoices] = useState<string[]>([]);
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [aiConsent, setAIConsent] = useState(false);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const request = useRef<AbortController | null>(null);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const focusQuestion = useRef(false);

  useEffect(() => () => request.current?.abort(), []);
  const plan = useMemo(() => buildMoneyPlan(state, profile, asOf), [state, profile, asOf]);
  const question = editing ?? nextPlanQuestion(profile, skipped);
  const showDraft = forcedDraft || question === null;
  const display = (value: number) => money(value, state.currency);
  const selected = new Set(plan.actions.filter(action => selection[action.id] ?? (action.kind === 'goal' && !action.existingId || action.kind === 'budget' && action.previous === null)).map(action => action.id));
  const prompt = question && questionText(question, profile, plan.typicalIncome, display);
  const locked = busy || reading;

  useEffect(() => {
    if (!focusQuestion.current || !question || showDraft) return;
    focusQuestion.current = false;
    questionInput.current?.focus({ preventScroll: true });
  }, [question, showDraft]);

  function addTurn(reply: string, next: PlanProfile) {
    if (!prompt) return;
    focusQuestion.current = true;
    setTurns(previous => [...previous.slice(-3), { question: prompt.title, reply }]);
    setProfile(next);
    if (editing && !(next.priority === 'saving' && (!next.goalName || !next.goalTarget) && (editing === 'priority' || editing === 'goal'))) setForcedDraft(true);
    setEditing(null);
    setAnswer('');
    setChoices([]);
    setSelection({});
    setSaved(false);
  }

  function quick(label: string, info: Partial<PlanProfile>) {
    const next = { ...profile, ...info };
    if (info.incomeMode && info.incomeMode !== 'entered') delete next.monthlyIncome;
    setNote('');
    addTurn(label, next);
  }

  function skip() {
    if (!question) return;
    setSkipped(previous => new Set([...previous, question]));
    quick('Decide later', question === 'income' ? { incomeMode: 'unknown' } : {});
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const reply = answer.trim();
    if (!question || !reply || locked || request.current) return;
    let signals: unknown;
    setNote('');
    if (canUseAI && aiConsent) {
      const controller = new AbortController();
      request.current = controller;
      setReading(true);
      try {
        const response = await fetch('/api/plan/interpret', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
          body: JSON.stringify({ mode, currency: state.currency, question, message: reply, consent: true }),
        });
        if (response.ok) signals = (await response.json()).signals;
        if (!signals && !controller.signal.aborted) setNote('AI assistance is unavailable. Finch used its guided questions for this reply.');
      } catch { if (!controller.signal.aborted) setNote('AI assistance is unavailable. Finch used its guided questions for this reply.'); }
      finally {
        request.current = null;
        if (!controller.signal.aborted) setReading(false);
      }
      if (controller.signal.aborted) return;
    }
    const next = interpretPlanReply(reply, question, profile, state.currency, plan.month, signals);
    if (JSON.stringify(next) === JSON.stringify(profile) && !editing) {
      setNote('Finch needs a little more detail. Try a specific answer or use one of the options below the question.');
      return;
    }
    addTurn(reply, next);
  }

  function edit() {
    setForcedDraft(false);
    setEditing('priority');
    setSkipped(new Set());
    setTurns([]);
    setChoices(profile.protectedCategories ?? []);
    setSelection({});
    setNote('');
    focusQuestion.current = true;
  }

  async function saveDraft() {
    try {
      const approved = plan.actions.filter(action => selected.has(action.id)).length;
      if (await onSave(applyMoneyPlan(state, profile, plan, selected), approved)) {
        setSaved(true);
        setSelection({});
        setNote('');
      }
    } catch (error) { setNote(error instanceof Error ? error.message : 'The plan could not be saved.'); }
  }

  return <div className="planning-layout">
    <div className="planning-main">
      {showDraft ? <PlanDraft {...{ plan, profile, selected, display, busy: locked, saved, onEvidence, onTransactions }}
        onToggle={id => setSelection(previous => ({ ...previous, [id]: !selected.has(id) }))} onEdit={edit} onSave={saveDraft} />
        : prompt && <section className="panel planning-interview">
          <div className="planning-interview-heading"><span className="finch-mark" aria-hidden="true" /><div><strong>Finch</strong><p className="panel-subtitle">Planning for {period(plan.month)}</p></div></div>
          {editing && <div className="planning-edit-field">
            <label className="field"><span className="label">Answer to update</span><select className="select" value={editing} disabled={locked} onChange={event => { setEditing(event.target.value as PlanQuestion); setAnswer(''); setNote(''); }}>
              {Object.entries(answerLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label><button type="button" className="btn btn-ghost btn-small" disabled={locked} onClick={() => { setForcedDraft(true); setEditing(null); setNote(''); }}>Back to draft</button>
          </div>}
          {turns.length > 0 && <ol className="planning-conversation" aria-label="Previous questions and replies">
            {turns.map((turn, index) => <li key={index}><p className="planning-past-question">{turn.question}</p><p className="planning-reply">{turn.reply}</p></li>)}
          </ol>}
          <div className="planning-question" aria-live="polite"><h2 id="planner-question">{prompt.title}</h2><p>{prompt.detail}</p></div>
          {question === 'priority' && <div className="planning-options" aria-label="Planning priorities">{Object.entries(PRIORITY_LABELS).map(([priority, label]) => <button type="button" className="btn btn-secondary btn-small" key={priority} disabled={locked} onClick={() => quick(label, { priority: priority as PlanProfile['priority'] })}>{label}</button>)}</div>}
          {question === 'goal' && state.goals.length > 0 && <div className="planning-options" aria-label="Existing goals">{state.goals.slice(0, 3).map(goal => <button type="button" className="btn btn-secondary btn-small" key={goal.id} disabled={locked} onClick={() => quick(goal.name, { goalName: goal.name, goalTarget: goal.target, goalMonth: goal.targetMonth })}>{goal.name}</button>)}</div>}
          {question === 'income' && plan.typicalIncome !== null && <div className="planning-options" aria-label="Income assumptions">
            <button type="button" className="btn btn-secondary btn-small" disabled={locked} onClick={() => quick('Use recorded income', { incomeMode: 'recorded' })}>Use recorded income</button>
            <button type="button" className="btn btn-secondary btn-small" disabled={locked} onClick={() => quick('Use a low-income month', { incomeMode: 'variable' })}>My income varies</button>
          </div>}
          {question === 'protect' && <div className="planning-options" aria-label="Spending to protect">
            {[...new Set([...plan.topCategories.map(row => row.category), ...plan.rows.filter(row => row.flexible && row.observed > 0).map(row => row.category), ...choices])].filter(category => category !== 'other').map(category => <button type="button" className="btn btn-secondary btn-small planning-chip" aria-pressed={choices.includes(category)} disabled={locked} key={category} onClick={() => setChoices(previous => previous.includes(category) ? previous.filter(value => value !== category) : [...previous, category])}>{title(category)}</button>)}
            <button type="button" className="btn btn-secondary btn-small" disabled={locked} onClick={() => quick(choices.length ? `Protect ${choices.map(title).join(', ')}` : 'Keep the essentials', { protectedCategories: choices })}>{choices.length ? 'Protect selected categories' : 'Keep the essentials'}</button>
          </div>}
          <form className="planning-reply-form" onSubmit={submit}>
            <label htmlFor="planning-answer" className="label">Your reply</label>
            <textarea id="planning-answer" ref={questionInput} className="textarea" aria-describedby="planner-question" value={answer} disabled={locked} maxLength={500} rows={3}
              placeholder={question === 'priority' ? 'I want to save for a laptop in eight months and keep my usual transport spending.' : 'Answer in your own words'} onChange={event => setAnswer(event.target.value)} />
            <div className="planning-submit"><button type="submit" className="btn btn-primary" disabled={locked || !answer.trim()}>{reading ? <LoaderCircle size={16} className="spinner" /> : <Send size={15} aria-hidden="true" />} {reading ? 'Reading your reply…' : 'Send reply'}</button>
              {question !== 'priority' && question !== 'protect' && <button className="btn btn-ghost btn-small" type="button" disabled={locked} onClick={skip}>Decide later</button>}
              <button className="btn btn-ghost btn-small planning-start-draft" type="button" disabled={locked} onClick={() => { setForcedDraft(true); setNote(''); }}>Draft from my ledger <ArrowRight size={15} aria-hidden="true" /></button>
            </div>
          </form>
          {canUseAI && <label className="check-label planning-consent"><input type="checkbox" disabled={locked} checked={aiConsent} onChange={event => setAIConsent(event.target.checked)} /> Let OpenRouter interpret my typed replies. Ledger records stay in Finch.</label>}
        </section>}
      {note && <p className="privacy-note" role="status"><CircleHelp size={16} aria-hidden="true" />{note}</p>}
    </div>
    <PlanningContext {...{ plan, profile, display }} />
  </div>;
}
