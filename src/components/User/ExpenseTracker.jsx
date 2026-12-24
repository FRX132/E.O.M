import React, { useState, useMemo, useEffect } from 'react';
import { useStore } from '../../store';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, ResponsiveContainer, Cell } from 'recharts';
import { toLocalDateStr } from '../../services/dateUtils';

const WalletIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="currentColor" viewBox="0 0 16 16">
    <path d="M12.136.326A1.5 1.5 0 0 1 14 1.78V3h.5A1.5 1.5 0 0 1 16 4.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 0 13.5v-9a1.5 1.5 0 0 1 1.432-1.499L12.136.326zM5.562 3H13V1.78a.5.5 0 0 0-.621-.484L5.562 3zM1.5 4a.5.5 0 0 0-.5.5v9a.5.5 0 0 0 .5.5h13a.5.5 0 0 0 .5-.5v-9a.5.5 0 0 0-.5-.5h-13z" />
  </svg>
);

const PILL_COLORS = {
  'Utilities': 'blue',
  'Development': 'blue',
  'Home': 'orange',
  'Investment': 'orange',
  'Food': 'yellow',
  'Personal': 'yellow',
  'Investments': 'orange',
  'Health': 'green',
  'Transport': 'purple',
  'Entertainment': 'pink'
};

const ASSET_TYPES = ['Bank', 'Cash', 'Stock', 'Crypto', 'Investment', 'Other'];

const DEFAULT_LIMITS = { daily: 50, weekly: 350, monthly: 2000, yearly: 24000 };

const toAmount = (value) => parseFloat(value) || 0;

// Entries can use a category that is not (or no longer) in the list, e.g. after
// deleting it or when the AI assistant added the expense. Keep it selectable,
// otherwise the select silently shows the first category instead.
const withCurrentCategory = (categories, current) =>
  categories.includes(current) ? categories : [current || '', ...categories];

export default function ExpenseTracker() {
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsMounted(true);
  }, []);

  const expenses = useStore(state => state.expenses);
  const assets = useStore(state => state.assets);
  const financeSettings = useStore(state => state.financeSettings);
  const profile = useStore(state => state.profile || {});
  const currency = profile.currencySymbol || '€';

  const setExpenses = useStore(state => state.setExpenses);
  const setAssets = useStore(state => state.setAssets);
  const setFinanceSettings = useStore(state => state.setFinanceSettings);

  const [activeTab, setActiveTab] = useState('This month');
  const [viewMode, setViewMode] = useState('expenses'); // 'expenses' or 'wallet'
  const [newCatName, setNewCatName] = useState('');
  const [isCatEditorOpen, setIsCatEditorOpen] = useState(false);

  const [editingLimit, setEditingLimit] = useState(null);
  const [tempLimit, setTempLimit] = useState('');

  const addRow = () => {
    const newEntry = {
      id: Date.now(),
      name: 'New expense',
      amount: 0.00,
      category: financeSettings.categories[0] || 'Uncategorized',
      account: 'Personal',
      date: toLocalDateStr(), // Use ISO for easier parsing
      dueDate: '', // For bills
      recurrence: 'None'
    };
    setExpenses(prev => [...prev, newEntry]);
  };

  const deleteRow = (id) => {
    setExpenses(prev => prev.filter(e => e.id !== id));
  };

  const updateRow = (id, field, value) => {
    setExpenses(prev => prev.map(e => {
      if (e.id !== id) return e;
      const updated = { ...e, [field]: value };
      // A new date also sets a new day of the month for future bookings
      if (field === 'date') delete updated.recurrenceDay;
      if (field === 'dueDate') delete updated.dueDay;
      return updated;
    }));
  };

  const deleteAsset = (id) => setAssets(prev => prev.filter(a => a.id !== id));

  const updateAsset = (id, field, value) => {
    setAssets(prev => prev.map(a => {
      if (a.id === id) {
        const updated = { ...a, [field]: value };
        if (field === 'amount') {
          // New assets start at 0, so the first real value is the baseline for % change
          const initial = a.initialAmount || a.amount || value;
          updated.initialAmount = initial;
          updated.change = initial ? ((value - initial) / Math.abs(initial)) * 100 : 0;
        }
        return updated;
      }
      return a;
    }));
  };

  const addAsset = () => {
    const newAsset = { id: Date.now(), name: 'New Asset', type: 'Bank', amount: 0.00, initialAmount: 0.00, change: 0 };
    setAssets(prev => [...prev, newAsset]);
  };

  const addCategory = () => {
    if (newCatName && !financeSettings.categories.includes(newCatName)) {
      setFinanceSettings({ categories: [...financeSettings.categories, newCatName] });
      setNewCatName('');
    }
  };

  const removeCategory = (cat) => {
    setFinanceSettings({ categories: financeSettings.categories.filter(c => c !== cat) });
  };

  const monthlyTotals = useMemo(() => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const data = months.map(m => ({ name: m, amount: 0 }));
    const currentYear = new Date().getFullYear();

    (expenses || []).forEach(exp => {
      if (!exp || !exp.date) return;
      // Extract year & month without timezone offset issues
      const parts = String(exp.date).split('-');
      let year, monthIdx;
      if (parts.length >= 2) {
        year = parseInt(parts[0], 10);
        monthIdx = parseInt(parts[1], 10) - 1;
      } else {
        const d = new Date(exp.date);
        year = d.getFullYear();
        monthIdx = d.getMonth();
      }

      if (year === currentYear && monthIdx >= 0 && monthIdx < 12) {
        data[monthIdx].amount += (parseFloat(exp.amount) || 0);
      }
    });
    return data;
  }, [expenses]);

  const currentMonthTotal = useMemo(() => {
    const currentMonthIdx = new Date().getMonth();
    return monthlyTotals[currentMonthIdx]?.amount || 0;
  }, [monthlyTotals]);

  const limits = useMemo(() => {
    return { ...DEFAULT_LIMITS, ...financeSettings.limits };
  }, [financeSettings.limits]);

  const budgetProgressMonthly = useMemo(() => {
    if (limits.monthly <= 0) return currentMonthTotal > 0 ? 100 : 0;
    return Math.max(0, Math.min(100, (currentMonthTotal / limits.monthly) * 100));
  }, [currentMonthTotal, limits.monthly]);

  const totalWealth = useMemo(() => {
    return (assets || []).reduce((sum, a) => sum + (a.amount || 0), 0);
  }, [assets]);

  const filteredExpenses = useMemo(() => {
    // Compare YYYY-MM-DD strings: new Date('YYYY-MM-DD') is UTC and can be off by a day
    const today = toLocalDateStr();
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 6);
    const weekStart = toLocalDateStr(weekAgo);

    return (expenses || []).filter(exp => {
      if (activeTab === 'All') return true;
      const date = String(exp.date || '');
      if (activeTab === 'Today') return date === today;
      if (activeTab === 'This week') return date >= weekStart && date <= today;
      if (activeTab === 'This month') return date.slice(0, 7) === today.slice(0, 7);
      return true;
    });
  }, [expenses, activeTab]);

  return (
    <div className="premium-container">
      <div className="premium-header-container">
        <div className="premium-icon-wrapper">
          <WalletIcon />
        </div>
        <h1 className="premium-title">Finance Hub</h1>
        <p className="premium-subtitle">Advanced Capital & Resource Management</p>
      </div>

      <div className="finance-stats-grid" style={{ marginBottom: '30px' }}>
        <div className="premium-card" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0, fontSize: '1rem' }}>Adjustable Limits</h3>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Tap value to adjust</span>
          </div>

          <div className="finance-limits-grid">
            {['Daily', 'Weekly', 'Monthly', 'Yearly'].map(timeframe => {
              const limit = limits[timeframe.toLowerCase()];
              // To be accurate, let's just display the limits as configurable inputs.
              return (
                <div key={timeframe} style={{ background: 'rgba(255,255,255,0.05)', padding: '12px', borderRadius: '10px' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '5px' }}>{timeframe} Limit</div>
                  {editingLimit === timeframe ? (
                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      <span style={{ color: 'var(--primary)', fontWeight: 800, fontSize: '1.2rem', marginRight: '4px' }}>{currency}</span>
                      <input
                        type="number"
                        autoFocus
                        value={tempLimit}
                        onChange={e => setTempLimit(e.target.value)}
                        onBlur={() => {
                          const val = parseInt(tempLimit);
                          if (!isNaN(val) && val >= 0) {
                            setFinanceSettings({
                              ...financeSettings,
                              limits: { ...limits, [timeframe.toLowerCase()]: val }
                            });
                          }
                          setEditingLimit(null);
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') e.target.blur();
                          if (e.key === 'Escape') setEditingLimit(null);
                        }}
                        style={{
                          background: 'rgba(0,0,0,0.2)',
                          border: '1px solid var(--primary)',
                          color: 'var(--primary)',
                          fontSize: '1.1rem',
                          fontWeight: 800,
                          width: '100%',
                          borderRadius: '6px',
                          outline: 'none',
                          padding: '2px 8px'
                        }}
                      />
                    </div>
                  ) : (
                    <div
                      style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--primary)', cursor: 'pointer', display: 'inline-block' }}
                      onClick={() => {
                        setEditingLimit(timeframe);
                        setTempLimit(limit);
                      }}
                      title="Click to edit limit"
                    >
                      {currency}{limit.toLocaleString()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{ marginTop: 'auto', paddingTop: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '5px' }}>
              <span>Monthly Budget Progress</span>
              <span style={{ color: budgetProgressMonthly > 90 ? 'var(--red-text)' : 'inherit' }}>
                {currency}{currentMonthTotal.toLocaleString()} / {currency}{limits.monthly.toLocaleString()}
              </span>
            </div>
            <div style={{ height: '8px', background: 'rgba(255,255,255,0.05)', borderRadius: '10px', overflow: 'hidden' }}>
              <div style={{
                width: `${budgetProgressMonthly}%`,
                height: '100%',
                background: budgetProgressMonthly > 90 ? 'var(--red-text)' : 'var(--primary)',
                transition: 'width 0.5s ease'
              }} />
            </div>
          </div>
        </div>

        <div className="notion-block" style={{ padding: '20px', height: '200px', minHeight: '200px', minWidth: 0 }}>
          {isMounted && (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyTotals}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--text-muted)', fontSize: 10 }} />
                <ReTooltip
                  cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                  contentStyle={{ background: 'rgba(15,15,20,0.9)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px' }}
                  itemStyle={{ color: 'var(--primary)' }}
                />
                <Bar dataKey="amount" radius={[4, 4, 0, 0]}>
                  {monthlyTotals.map((entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={index === new Date().getMonth() ? 'var(--primary)' : 'rgba(255,255,255,0.1)'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="notion-block" style={{ marginBottom: '20px' }}>
        <div className="notion-tabs" style={{ paddingBottom: '10px' }}>
          <button className={`notion-tab ${viewMode === 'expenses' ? 'active' : ''}`} onClick={() => setViewMode('expenses')}>
            💸 Expenses & Bills
          </button>
          <button className={`notion-tab ${viewMode === 'wallet' ? 'active' : ''}`} onClick={() => setViewMode('wallet')}>
            💳 Assets & Net Worth
          </button>
          <button
            className={`notion-tab ${isCatEditorOpen ? 'active' : ''}`}
            onClick={() => setIsCatEditorOpen(!isCatEditorOpen)}
            style={{ marginLeft: 'auto', border: '1px solid var(--border-color)', borderRadius: '20px', padding: '4px 15px' }}
          >
            ⚙️ Categories
          </button>
        </div>
      </div>

      {isCatEditorOpen && (
        <div className="notion-block scale-in" style={{ padding: '20px', marginBottom: '20px', background: 'rgba(var(--primary-rgb), 0.05)', border: '1px dashed var(--primary)' }}>
          <h4 style={{ margin: '0 0 15px 0' }}>Manage Expense Categories</h4>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '15px' }}>
            {financeSettings.categories.map(cat => (
              <span key={cat} className={`pill ${PILL_COLORS[cat] || 'blue'}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingRight: '8px' }}>
                {cat}
                <button
                  onClick={() => removeCategory(cat)}
                  style={{ background: 'none', border: 'none', color: 'inherit', fontWeight: 800, cursor: 'pointer', padding: '0 4px', opacity: 0.5 }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div style={{ display: 'flex', gap: '10px' }}>
            <input
              className="notion-input"
              placeholder="New category name..."
              value={newCatName}
              onChange={e => setNewCatName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addCategory()}
              style={{ maxWidth: '250px' }}
            />
            <button className="notion-button" onClick={addCategory} style={{ padding: '8px 20px' }}>Add Category</button>
          </div>
        </div>
      )}

      {viewMode === 'expenses' ? (
        <div className="notion-block" style={{ minWidth: 0 }}>
          <div className="notion-header" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>💸 Ledger</span>
            <span style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>{filteredExpenses.length} entries</span>
          </div>

          <div className="notion-tabs">
            {['Today', 'This week', 'This month', 'All'].map(tab => (
              <button key={tab} className={`notion-tab ${activeTab === tab ? 'active' : ''}`} onClick={() => setActiveTab(tab)}>{tab}</button>
            ))}
            <button style={{ marginLeft: 'auto', background: 'var(--primary)', color: '#fff', padding: '4px 16px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 700 }} onClick={addRow}>
              + Add Transaction
            </button>
          </div>

          <p style={{ margin: 0, padding: '10px 20px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            ↻ Recurring entries are booked automatically when due. Edit the newest entry to change the series; set it to None or delete it to end the series.
          </p>

          <div className="notion-table-wrapper desktop-only-table" style={{ overflowX: 'auto', padding: '0 20px 20px', minWidth: 0 }}>
            <table className="notion-table" style={{ minWidth: '1000px' }}>
              <thead>
                <tr>
                  <th style={{ width: '22%' }}>Aa Description</th>
                  <th style={{ width: '12%' }}># Amount</th>
                  <th style={{ width: '15%' }}>◘ Category</th>
                  <th style={{ width: '10%' }}>● Account</th>
                  <th style={{ width: '12%' }}>📅 Trans. Date</th>
                  <th style={{ width: '12%' }}>↻ Recurrence</th>
                  <th style={{ width: '12%' }}>🔔 Billing Date</th>
                  <th style={{ width: '5%' }}></th>
                </tr>
              </thead>
              <tbody>
                {filteredExpenses.map((expense) => (
                  <ExpenseRow
                    key={expense.id}
                    expense={expense}
                    categories={financeSettings.categories}
                    currency={currency}
                    updateRow={updateRow}
                    deleteRow={deleteRow}
                  />
                ))}
                <tr>
                  <td colSpan="8">
                    <button onClick={addRow} style={{ color: 'var(--text-muted)', fontSize: '0.85rem', padding: '15px 10px', width: '100%', textAlign: 'left' }}>
                      + New transaction entry
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="finance-mobile-cards mobile-only-cards">
            {filteredExpenses.map((expense) => (
              <MobileExpenseCard
                key={expense.id}
                expense={expense}
                categories={financeSettings.categories}
                currency={currency}
                updateRow={updateRow}
                deleteRow={deleteRow}
              />
            ))}
            <button className="mobile-add-btn" onClick={addRow}>
              + Add Transaction
            </button>
          </div>
        </div>
      ) : (
        <div className="notion-block scale-in">
          <div className="notion-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>💳 Capital Assets</span>
            <span style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--primary)' }}>Total: {currency}{totalWealth.toLocaleString()}</span>
          </div>

          <div style={{ padding: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '20px', marginBottom: '30px' }}>
              {ASSET_TYPES.map(type => {
                const items = assets.filter(a => a.type === type);
                const typeTotal = items.reduce((sum, a) => sum + (a.amount || 0), 0);

                return (
                  <div key={type} className="premium-card">
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '1px' }}>{type} Balance</div>
                    <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', marginTop: '5px' }}>{currency}{typeTotal.toLocaleString()}</div>
                    <div style={{ position: 'absolute', top: '15px', right: '15px', opacity: 0.2, fontSize: '1.5rem' }}>
                      {type === 'Bank' ? '🏛️' : type === 'Cash' ? '💵' : type === 'Stock' ? '📈' : type === 'Crypto' ? '🪙' : type === 'Investment' ? '🏦' : '📦'}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="notion-table-wrapper desktop-only-table" style={{ overflowX: 'auto', minWidth: 0, marginBottom: '10px' }}>
              <table className="notion-table" style={{ minWidth: '600px' }}>
                <thead>
                  <tr>
                    <th>Aa Asset Name</th>
                    <th>◘ Type</th>
                    <th># Value</th>
                    <th>% Change</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {assets.map((asset) => (
                    <AssetRow
                      key={asset.id}
                      asset={asset}
                      types={ASSET_TYPES}
                      currency={currency}
                      updateAsset={updateAsset}
                      deleteAsset={deleteAsset}
                    />
                  ))}
                </tbody>
              </table>
            </div>

            <div className="finance-mobile-cards mobile-only-cards">
              {assets.map((asset) => (
                <MobileAssetCard
                  key={asset.id}
                  asset={asset}
                  types={ASSET_TYPES}
                  currency={currency}
                  updateAsset={updateAsset}
                  deleteAsset={deleteAsset}
                />
              ))}
            </div>

            <button onClick={addAsset} style={{ color: 'var(--primary)', fontSize: '0.85rem', padding: '20px 0', width: '100%', textAlign: 'left', borderTop: '1px solid var(--border-color)', marginTop: '10px', fontWeight: 600 }}>
              + Register New Capital Asset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Memoized Child Components to Eliminate Mobile WebView Typing Lag ──

// Keeps typed text local and saves it once on blur/Enter (Escape discards it).
// Rows therefore stay mounted while editing, so Tab and the next click keep working.
function DraftInput({ value, onCommit, parse, required, ...props }) {
  const [draft, setDraft] = useState(null); // null = not being edited

  const handleBlur = () => {
    if (draft === null) return;
    setDraft(null);
    if (required && draft === '') return;
    const next = parse ? parse(draft) : draft;
    if (next !== value) onCommit(next);
  };

  return (
    <input
      {...props}
      value={draft ?? value ?? ''}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={handleBlur}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.target.blur();
        if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

const ExpenseRow = React.memo(({ expense, categories, currency, updateRow, deleteRow }) => {
  return (
    <tr>
      <td>
        <DraftInput
          value={expense.name}
          onCommit={(value) => updateRow(expense.id, 'name', value)}
          style={{ background: 'transparent', border: 'none', color: 'inherit', width: '100%', outline: 'none' }}
        />
      </td>
      <td>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span style={{ color: 'var(--text-muted)', marginRight: '4px' }}>{currency}</span>
          <DraftInput
            type="number"
            value={expense.amount}
            onCommit={(value) => updateRow(expense.id, 'amount', value)}
            parse={toAmount}
            style={{ background: 'transparent', border: 'none', color: 'inherit', width: '80px', outline: 'none', fontWeight: 600 }}
          />
        </div>
      </td>
      <td>
        <select
          value={expense.category || ''}
          onChange={(e) => updateRow(expense.id, 'category', e.target.value)}
          className={`pill ${PILL_COLORS[expense.category] || 'blue'}`}
          style={{ border: 'none', appearance: 'none', outline: 'none', width: '100%' }}
        >
          {withCurrentCategory(categories, expense.category).map(c => <option key={c} value={c}>{c || 'Uncategorized'}</option>)}
        </select>
      </td>
      <td>
        <DraftInput
          value={expense.account}
          onCommit={(value) => updateRow(expense.id, 'account', value)}
          style={{ background: 'transparent', border: 'none', color: 'inherit', width: '100%', outline: 'none', fontSize: '0.85rem' }}
        />
      </td>
      <td>
        <DraftInput
          type="date"
          value={expense.date}
          onCommit={(value) => updateRow(expense.id, 'date', value)}
          required
          style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', fontSize: '0.8rem', outline: 'none' }}
        />
      </td>
      <td>
        <select
          value={expense.recurrence || 'None'}
          onChange={(e) => updateRow(expense.id, 'recurrence', e.target.value)}
          style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.1)', color: 'var(--text-main)', fontSize: '0.8rem', outline: 'none', borderRadius: '4px', padding: '2px 5px' }}
        >
          <option value="None">None</option>
          <option value="Daily">Daily</option>
          <option value="Weekly">Weekly</option>
          <option value="Monthly">Monthly</option>
          <option value="Yearly">Yearly</option>
        </select>
      </td>
      <td>
        <DraftInput
          type="date"
          value={expense.dueDate || ''}
          onCommit={(value) => updateRow(expense.id, 'dueDate', value)}
          style={{
            background: expense.dueDate ? 'rgba(var(--primary-rgb), 0.1)' : 'transparent',
            border: 'none',
            color: expense.dueDate ? 'var(--primary)' : 'var(--text-muted)',
            fontSize: '0.8rem',
            outline: 'none',
            borderRadius: '4px',
            padding: '2px 5px'
          }}
        />
      </td>
      <td style={{ textAlign: 'right' }}>
        <button onClick={() => deleteRow(expense.id)} style={{ color: 'var(--red-text)', opacity: 0.5, fontSize: '1.2rem', padding: '0 5px' }}>×</button>
      </td>
    </tr>
  );
});

ExpenseRow.displayName = 'ExpenseRow';

const AssetRow = React.memo(({ asset, types, currency, updateAsset, deleteAsset }) => {
  return (
    <tr>
      <td>
        <DraftInput
          value={asset.name}
          onCommit={(value) => updateAsset(asset.id, 'name', value)}
          style={{ background: 'transparent', border: 'none', color: 'inherit', width: '100%', outline: 'none' }}
        />
      </td>
      <td>
        <select
          value={asset.type}
          onChange={(e) => updateAsset(asset.id, 'type', e.target.value)}
          className={`pill blue`}
          style={{ border: 'none', appearance: 'none', outline: 'none' }}
        >
          {types.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </td>
      <td>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span style={{ color: 'var(--text-muted)', marginRight: '4px' }}>{currency}</span>
          <DraftInput
            type="number"
            value={asset.amount}
            onCommit={(value) => updateAsset(asset.id, 'amount', value)}
            parse={toAmount}
            style={{ background: 'transparent', border: 'none', color: 'inherit', maxWidth: '100px', outline: 'none', fontWeight: 600 }}
          />
        </div>
      </td>
      <td>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <span style={{
            color: (asset.change || 0) >= 0 ? 'var(--green-text)' : 'var(--red-text)',
            fontWeight: 800,
            fontSize: '0.9rem'
          }}>
            {(asset.change || 0) >= 0 ? '+' : ''}{(asset.change || 0).toFixed(1)}%
          </span>
        </div>
      </td>
      <td>
        <button onClick={() => deleteAsset(asset.id)} style={{ color: 'var(--red-text)', opacity: 0.5, fontSize: '1.2rem' }}>×</button>
      </td>
    </tr>
  );
});

AssetRow.displayName = 'AssetRow';

const MobileExpenseCard = React.memo(({ expense, categories, currency, updateRow, deleteRow }) => {
  return (
    <div className="finance-mobile-card">
      <div className="mobile-card-row primary-row">
        <DraftInput
          className="mobile-card-title-input"
          value={expense.name}
          onCommit={(value) => updateRow(expense.id, 'name', value)}
          placeholder="Expense title..."
        />
        <div className="mobile-card-amount">
          <span style={{ color: 'var(--text-muted)', marginRight: '2px' }}>{currency}</span>
          <DraftInput
            type="number"
            className="mobile-card-amount-input"
            value={expense.amount}
            onCommit={(value) => updateRow(expense.id, 'amount', value)}
            parse={toAmount}
          />
        </div>
      </div>

      <div className="mobile-card-row tags-row">
        <select
          value={expense.category || ''}
          onChange={(e) => updateRow(expense.id, 'category', e.target.value)}
          className={`pill ${PILL_COLORS[expense.category] || 'blue'} mobile-select`}
        >
          {withCurrentCategory(categories, expense.category).map(c => <option key={c} value={c}>{c || 'Uncategorized'}</option>)}
        </select>
        <DraftInput
          className="mobile-account-input"
          value={expense.account}
          onCommit={(value) => updateRow(expense.id, 'account', value)}
          placeholder="Account..."
        />
        <select
          value={expense.recurrence || 'None'}
          onChange={(e) => updateRow(expense.id, 'recurrence', e.target.value)}
          className="mobile-recurrence-select"
        >
          <option value="None">Once</option>
          <option value="Daily">Daily</option>
          <option value="Weekly">Weekly</option>
          <option value="Monthly">Monthly</option>
          <option value="Yearly">Yearly</option>
        </select>
      </div>

      <div className="mobile-card-row footer-row">
        <div className="mobile-date-field">
          <span className="mobile-date-label">Trans:</span>
          <DraftInput
            type="date"
            value={expense.date}
            onCommit={(value) => updateRow(expense.id, 'date', value)}
            required
          />
        </div>
        <div className="mobile-date-field">
          <span className="mobile-date-label">Due:</span>
          <DraftInput
            type="date"
            value={expense.dueDate || ''}
            onCommit={(value) => updateRow(expense.id, 'dueDate', value)}
          />
        </div>
        <button
          onClick={() => deleteRow(expense.id)}
          className="mobile-delete-btn"
          title="Delete entry"
        >
          ✕
        </button>
      </div>
    </div>
  );
});

MobileExpenseCard.displayName = 'MobileExpenseCard';

const MobileAssetCard = React.memo(({ asset, types, currency, updateAsset, deleteAsset }) => {
  return (
    <div className="finance-mobile-card">
      <div className="mobile-card-row primary-row">
        <DraftInput
          className="mobile-card-title-input"
          value={asset.name}
          onCommit={(value) => updateAsset(asset.id, 'name', value)}
          placeholder="Asset name..."
        />
        <select
          value={asset.type}
          onChange={(e) => updateAsset(asset.id, 'type', e.target.value)}
          className="pill blue mobile-select"
        >
          {types.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>

      <div className="mobile-card-row footer-row" style={{ marginTop: '8px' }}>
        <div className="mobile-card-amount">
          <span style={{ color: 'var(--text-muted)', marginRight: '2px' }}>{currency}</span>
          <DraftInput
            type="number"
            className="mobile-card-amount-input"
            value={asset.amount}
            onCommit={(value) => updateAsset(asset.id, 'amount', value)}
            parse={toAmount}
          />
        </div>
        <span className={`mobile-change-badge ${(asset.change || 0) >= 0 ? 'pos' : 'neg'}`}>
          {(asset.change || 0) >= 0 ? '+' : ''}{(asset.change || 0).toFixed(1)}%
        </span>
        <button
          onClick={() => deleteAsset(asset.id)}
          className="mobile-delete-btn"
          title="Delete asset"
        >
          ✕
        </button>
      </div>
    </div>
  );
});

MobileAssetCard.displayName = 'MobileAssetCard';

