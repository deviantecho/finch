import { emptyState, type FinanceState, type Transaction, type TransactionType } from './finance';

/** Entirely fictional, fixed-period demo data; never mixed into a personal workspace. */
export function seedState(): FinanceState {
  const state = emptyState();
  state.openingBalance = 1800000;
  const add = (month: string, day: number, amount: number, category: string, description: string, type: TransactionType = 'expense') => {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    state.transactions.push({ id: `demo-${month}-${state.transactions.length + 1}`, type, amount: Math.round(amount * 100), category, description, date, createdAt: `${date}T10:00:00.000Z` });
  };
  for (const month of ['2026-09', '2026-10', '2026-11']) {
    const november = month === '2026-11';
    add(month, 1, 35000, 'salary', 'Monthly internship stipend', 'income');
    add(month, 2, 12000, 'housing', 'Rent — shared apartment');
    add(month, 3, 320, 'transport', 'Metro card recharge');
    add(month, 4, 620, 'food', 'Weekly groceries');
    add(month, 5, november ? 149 : 119, 'subscriptions', 'Spotify Premium');
    add(month, 6, 240, 'food', 'Campus café');
    add(month, 7, 180, 'transport', 'Auto ride');
    add(month, 8, 499, 'education', 'Technical books');
    add(month, 9, 780, 'shopping', 'Everyday essentials');
    add(month, 10, 450, 'food', 'Weekend groceries');
    add(month, 11, 7000, 'freelance', 'Design project payment', 'income');
    add(month, 12, 5000, 'other', 'Transfer to savings account', 'transfer');
    add(month, 13, november ? 840 : 250, 'food', 'Dinner with friends');
    add(month, 14, 360, 'health', 'Pharmacy');
    add(month, 15, 250, 'transport', 'Metro recharge');
    add(month, 16, november ? 620 : 190, 'food', 'Food delivery');
    add(month, 18, 350, 'entertainment', 'Movie tickets');
    add(month, 20, 180, 'food', 'Coffee and snacks');
    add(month, 21, 420, 'shopping', 'Phone accessories');
    add(month, 22, 120, 'transport', 'Bus and metro');
    add(month, 23, 560, 'food', 'Groceries');
    if (!november) {
      add(month, 24, 799, 'housing', 'Internet monthly bill');
      add(month, 28, 499, 'subscriptions', 'Netflix monthly plan');
    }
  }
  add('2026-11', 17, 1800, 'food', 'Birthday dinner');
  add('2026-11', 19, 520, 'food', 'Food delivery');
  add('2026-11', 19, 520, 'food', 'Food delivery');
  add('2026-11', 24, 779, 'other', 'UPI payment · merchant 7K2');
  add('2026-11', 25, 420, 'shopping', 'Phone accessories refund', 'refund');
  add('2026-11', 26, 620, 'food', 'Weekend takeaway');
  add('2026-11', 27, 550, 'entertainment', 'Live music evening');
  state.transactions.sort((a: Transaction, b: Transaction) => b.date.localeCompare(a.date));
  state.budgets = [
    { id: 'budget-food', category: 'food', limit: 550000 },
    { id: 'budget-housing', category: 'housing', limit: 1300000 },
    { id: 'budget-transport', category: 'transport', limit: 200000 },
    { id: 'budget-shopping', category: 'shopping', limit: 300000 },
    { id: 'budget-subscriptions', category: 'subscriptions', limit: 100000 },
    { id: 'budget-entertainment', category: 'entertainment', limit: 150000 },
    { id: 'budget-education', category: 'education', limit: 200000 },
    { id: 'budget-health', category: 'health', limit: 100000 },
    { id: 'budget-other', category: 'other', limit: 100000 },
  ];
  state.bills = [
    { id: 'bill-rent', name: 'Rent', amount: 1200000, day: 2, category: 'housing', active: true },
    { id: 'bill-spotify', name: 'Spotify', amount: 14900, day: 5, category: 'subscriptions', active: true },
    { id: 'bill-internet', name: 'Internet', amount: 79900, day: 24, category: 'housing', active: true },
    { id: 'bill-netflix', name: 'Netflix', amount: 49900, day: 28, category: 'subscriptions', active: true },
  ];
  state.goals = [
    { id: 'goal-buffer', name: 'Emergency buffer', target: 10000000, saved: 4200000 },
    { id: 'goal-laptop', name: 'Next laptop', target: 8000000, saved: 2850000 },
  ];
  state.audit = [{ id: 'demo-created', date: '2026-11-28T09:00:00.000Z', action: 'Demo workspace created', detail: 'Fictional transactions for September–November 2026. Your personal workspace starts empty.' }];
  return state;
}
