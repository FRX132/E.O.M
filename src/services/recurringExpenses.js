import { toLocalDateStr } from './dateUtils';

// A recurring expense "rolls forward": once its next date is reached, a new entry
// is booked and takes over the recurrence. The newest entry is therefore always the
// active one: changing its amount affects future bookings, setting it to "None" or
// deleting it ends the series.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_STEPS = 5000; // guards against absurd dates such as year 0002

// anchorDay keeps monthly series on their day: Jan 31 -> Feb 28 -> Mar 31
export const nextOccurrence = (dateStr, recurrence, anchorDay) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (recurrence === 'Daily') return toLocalDateStr(new Date(y, m - 1, d + 1));
  if (recurrence === 'Weekly') return toLocalDateStr(new Date(y, m - 1, d + 7));
  const months = recurrence === 'Monthly' ? 1 : recurrence === 'Yearly' ? 12 : 0;
  if (!months) return null;
  const lastDay = new Date(y, m - 1 + months + 1, 0).getDate();
  return toLocalDateStr(new Date(y, m - 1 + months, Math.min(anchorDay || d, lastDay)));
};

const dayOf = (dateStr) => Number(dateStr.slice(8, 10));

const isRecurring = (e) =>
  !!e && !!e.recurrence && e.recurrence !== 'None' && DATE_RE.test(e.date || '');

let idCounter = 0;
const newId = () => `rec-${Date.now()}-${++idCounter}`;

// Run once when the feature is activated. Recurrence had no effect before, so the same
// bill may have been added by hand every month. Only its newest entry stays recurring.
export const retireOldRecurrences = (expenses) => {
  const seriesKey = (e) => JSON.stringify([e.name, e.category, e.account, e.recurrence]);
  const newest = new Map();
  expenses.filter(isRecurring).forEach((e) => {
    const key = seriesKey(e);
    if (!newest.has(key) || e.date > newest.get(key)) newest.set(key, e.date);
  });
  return expenses.map((e) =>
    isRecurring(e) && e.date < newest.get(seriesKey(e)) ? { ...e, recurrence: 'None' } : e
  );
};

// Returns the same array when nothing is due. Occurrences before `since` are skipped,
// so activating this feature does not rewrite past months.
export const bookRecurringExpenses = (expenses, today, since) => {
  let changed = false;
  const result = [];
  expenses.forEach((expense) => {
    if (!isRecurring(expense)) {
      result.push(expense);
      return;
    }

    const { recurrence } = expense;
    const recurrenceDay = expense.recurrenceDay || dayOf(expense.date);
    const hasDue = DATE_RE.test(expense.dueDate || '');
    const dueDay = hasDue ? (expense.dueDay || dayOf(expense.dueDate)) : undefined;

    const booked = [];
    let date = expense.date;
    let dueDate = expense.dueDate || '';
    for (let i = 0; i < MAX_STEPS; i++) {
      date = nextOccurrence(date, recurrence, recurrenceDay);
      if (!date || date > today) break;
      if (hasDue) dueDate = nextOccurrence(dueDate, recurrence, dueDay);
      if (date < since) continue;
      booked.push({
        ...expense,
        id: newId(),
        recurrenceDay,
        ...(hasDue ? { dueDay } : {}),
        date,
        dueDate,
        recurrence: 'None'
      });
    }

    if (booked.length === 0) {
      result.push(expense);
      return;
    }
    changed = true;
    booked[booked.length - 1].recurrence = recurrence;
    result.push({ ...expense, recurrence: 'None' }, ...booked);
  });

  return changed ? result : expenses;
};
