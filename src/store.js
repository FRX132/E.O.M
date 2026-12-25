import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_NEWS_FEEDS } from './services/newsService';
import { playXPChime, playLevelUpSound } from './services/soundService';
import { calculateRank, DEFAULT_WEB_APP_URL } from './constants';
import { persistentStorage, onPersisted, onStorageError, requestPersistentStorage, getLastPersisted } from './services/persistentStorage';
import { createProfileImageStorage, mergeImages, imagesKey } from './services/profileImageStorage';
import { setupMaster } from './services/vaultCrypto';
import { toLocalDateStr } from './services/dateUtils';
import { bookRecurringExpenses, retireOldRecurrences } from './services/recurringExpenses';

// Pre-IndexedDB data lived in separate localStorage keys. Keys read here are
// deleted after hydration so they are not parsed again on every start.
const legacyKeysRead = new Set();
const migrateLegacyData = (key, defaultVal) => {
  legacyKeysRead.add(key);
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch (e) {
    console.error(`Failed to parse legacy ${key}`, e);
  }
  return defaultVal;
};

// Merge legacy feeds with any newly introduced default global outlets
const migrateFeeds = (key, defaultFeeds) => {
  const loaded = migrateLegacyData(key, defaultFeeds);
  if (!Array.isArray(loaded) || loaded.length === 0) return defaultFeeds;
  const existingIds = new Set(loaded.map(f => f.id));
  const missingDefaults = defaultFeeds.filter(f => !existingIds.has(f.id));
  if (missingDefaults.length > 0) {
    return [...loaded, ...missingDefaults];
  }
  return loaded;
};

const generateEmptyHabitDays = () => {
  const days = [];
  const now = new Date();
  for (let i = 0; i < 10; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    days.push({
      id: toLocalDateStr(d),
      date: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
      habits: [] // Start empty, sync logic will populate this
    });
  }
  return days;
};

const EMPTY_STATE = {
  profile: {
    username: '',
    password: '',
    age: '',
    education: '',
    height: '',
    weight: '',
    gender: 'Other',
    targetWeight: '',
    activityLevel: 'Moderate',
    fitnessGoal: 'Maintain',
    bodyFat: '',
    profilePicture: '',
    backgroundImage: '',
    heroImage: '',
    xp: 0,
    currencySymbol: '€',
    webAppUrl: DEFAULT_WEB_APP_URL
  },
  activeQuests: [], // [{ skillId, progress: 0, daysLeft: duration }]
  expenses: [],
  assets: [],
  habits: generateEmptyHabitDays(),
  customHabitTemplates: [],
  goals: { week: [], month: [], year: [] },
  fridge: [],
  targets: [],
  books: [],
  movies: [],
  workouts: [],
  languages: [],
  trips: [],
  journal: [],
  editorFiles: [],
  trades: [],
  watchlist: [],
  tradingTrends: [],
  tradingStrategies: [],
  tradingAnalyses: [],
  tradingPlan: { goals: '', rules: '', mindset: '', routine: '' },
  calendarEvents: [],
  skills: ['core'], // Core skill is unlocked by default!
  canvasNodes: null,
  canvasEdges: null,
  aiKnowledgeBase: [],
  timetableBlocks: [],
  passwordsVault: [],
  masterPasswordHash: "",
  newsBookmarks: [],
  customNewsFeeds: DEFAULT_NEWS_FEEDS,
  newsSettings: {
    defaultCategory: 'all',
    defaultLanguage: 'all',
    layout: 'grid',
    autoRefreshInterval: 0,
    showTicker: true
  },
  newsHistory: [],
  isAuthenticated: false,
  autoBackupPath: null,
  appLockHash: '', // PBKDF2 hash of the app password (never the plaintext)
  appLockSettings: { autoLockMinutes: 30, touchId: true },
  theme: 'dark',
  accentColor: '#d48f48',
  globalLoading: null, // { active: true, title, subtitle, progress, icon }
  aiSettings: {
    provider: 'local',
    apiKey: '',
    model: 'gpt-4o-mini',
    endpoint: ''
  },
  designSettings: {
    enabled: false,
    blur: 10,
    radius: 12,
    isNeon: false,
    isCompact: false,
    font: 'Inter',
    template: 'default'
  },
  financeSettings: {
    categories: ['Utilities', 'Development', 'Home', 'Investment', 'Food', 'Entertainment', 'Health', 'Transport'],
    limits: {
      daily: 50,
      weekly: 350,
      monthly: 2000,
      yearly: 24000
    }
  },
  overviewSettings: {
    layout: 0,
    visibleWidgets: {
      clock: true,
      calendar: true,
      habits: true,
      finances: true,
      goals: true,
      fridge: true,
      objective: true,
      rule: true,
      sync: true
    },
    widgetTitles: {
      clock: "Clock",
      calendar: "Calendar",
      habits: "Daily Habits",
      finances: "Finances & Wallet",
      goals: "Active Goals",
      fridge: "Fridge Status",
      objective: "Primary Objective",
      rule: "Daily Rule",
      sync: "Stats"
    },
    visibleStatsBars: {
      expenses: true,
      goals: true,
      habits: true,
      fridge: true,
      targets: true,
      library: true,
      cinema: true,
      quests: true
    }
  }
};

// Initial App State (tries to load legacy localstorage if present)
const initialState = {
  profile: migrateLegacyData('os_profile', EMPTY_STATE.profile),
  activeQuests: migrateLegacyData('os_active_quests', EMPTY_STATE.activeQuests),
  expenses: migrateLegacyData('os_expenses', EMPTY_STATE.expenses),
  assets: migrateLegacyData('os_assets', EMPTY_STATE.assets),
  habits: migrateLegacyData('os_habits', EMPTY_STATE.habits),
  customHabitTemplates: migrateLegacyData('os_custom_habit_templates', EMPTY_STATE.customHabitTemplates),
  goals: migrateLegacyData('os_goals', EMPTY_STATE.goals),
  fridge: migrateLegacyData('os_fridge', EMPTY_STATE.fridge),
  targets: migrateLegacyData('os_bigtargets', EMPTY_STATE.targets),
  skills: migrateLegacyData('os_skills', EMPTY_STATE.skills),
  books: migrateLegacyData('os_books', EMPTY_STATE.books),
  movies: migrateLegacyData('os_movies', EMPTY_STATE.movies),
  workouts: migrateLegacyData('os_workouts', EMPTY_STATE.workouts),
  languages: migrateLegacyData('os_languages', EMPTY_STATE.languages),
  trips: migrateLegacyData('os_trips', EMPTY_STATE.trips), // Added for Trip Mode
  canvasNodes: migrateLegacyData('os_canvas_nodes', EMPTY_STATE.canvasNodes),
  canvasEdges: migrateLegacyData('os_canvas_edges', EMPTY_STATE.canvasEdges),
  aiKnowledgeBase: migrateLegacyData('os_knowledge_base', EMPTY_STATE.aiKnowledgeBase),
  timetableBlocks: migrateLegacyData('os_timetable_blocks', EMPTY_STATE.timetableBlocks),
  passwordsVault: migrateLegacyData('os_passwords_vault', EMPTY_STATE.passwordsVault),
  masterPasswordHash: migrateLegacyData('os_master_password_hash', EMPTY_STATE.masterPasswordHash),
  newsBookmarks: migrateLegacyData('os_news_bookmarks', EMPTY_STATE.newsBookmarks),
  customNewsFeeds: migrateFeeds('os_custom_news_feeds', DEFAULT_NEWS_FEEDS),
  newsSettings: migrateLegacyData('os_news_settings', EMPTY_STATE.newsSettings),
  newsHistory: migrateLegacyData('os_news_history', EMPTY_STATE.newsHistory),
  journal: migrateLegacyData('os_journal', EMPTY_STATE.journal),
  editorFiles: migrateLegacyData('os_editor_files', EMPTY_STATE.editorFiles),
  trades: migrateLegacyData('os_trades', EMPTY_STATE.trades),
  calendarEvents: migrateLegacyData('os_calendar_events', EMPTY_STATE.calendarEvents || []),
  watchlist: migrateLegacyData('os_watchlist', EMPTY_STATE.watchlist),
  tradingTrends: migrateLegacyData('os_trading_trends', EMPTY_STATE.tradingTrends),
  tradingStrategies: migrateLegacyData('os_trading_strategies', EMPTY_STATE.tradingStrategies),
  tradingAnalyses: migrateLegacyData('os_trading_analyses', EMPTY_STATE.tradingAnalyses),
  tradingPlan: migrateLegacyData('os_trading_plan', EMPTY_STATE.tradingPlan),
  isAuthenticated: migrateLegacyData('os_is_authenticated', false),
  autoBackupPath: migrateLegacyData('os_auto_backup_path', EMPTY_STATE.autoBackupPath),
  appLockHash: EMPTY_STATE.appLockHash,
  appLockSettings: EMPTY_STATE.appLockSettings,
  theme: migrateLegacyData('os_theme', EMPTY_STATE.theme),
  accentColor: migrateLegacyData('os_accent_color', EMPTY_STATE.accentColor),
  aiSettings: migrateLegacyData('os_ai_settings', EMPTY_STATE.aiSettings),
  designSettings: migrateLegacyData('os_design_settings', EMPTY_STATE.designSettings),
  financeSettings: migrateLegacyData('os_finance_settings', EMPTY_STATE.financeSettings),
  overviewSettings: migrateLegacyData('os_overview_settings', EMPTY_STATE.overviewSettings),
  recentRankUp: null,
};

const shouldTemplateBeActiveOnDate = (template, dateStr) => {
  if (!template) return false;

  if (template.startDate && dateStr < template.startDate) {
    return false;
  }

  if (template.startDate && template.streakGoal) {
    const [y, m, d] = template.startDate.split('-').map(Number);
    const startDateObj = new Date(y, m - 1, d);
    startDateObj.setDate(startDateObj.getDate() + Number(template.streakGoal) - 1);
    const ye = startDateObj.getFullYear();
    const mo = String(startDateObj.getMonth() + 1).padStart(2, '0');
    const da = String(startDateObj.getDate()).padStart(2, '0');
    const endDateStr = `${ye}-${mo}-${da}`;
    if (dateStr > endDateStr) {
      return false;
    }
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);

  if (template.repeat === 'Daily') {
    return true;
  }

  if (template.repeat === 'Weekly') {
    const weekdayName = dateObj.toLocaleDateString('en-US', { weekday: 'long' });
    return (template.weekdays || []).includes(weekdayName);
  }

  if (template.repeat === 'Monthly') {
    if (!template.createdAt) return false;
    const createDate = new Date(template.createdAt);
    return dateObj.getDate() === createDate.getDate();
  }

  if (template.repeat === 'Once') {
    const targetDateStr = template.startDate || (template.createdAt ? template.createdAt.split('T')[0] : null);
    if (!targetDateStr) return false;
    return dateStr === targetDateStr;
  }

  return false;
};

const syncHabitsInternal = (currentHabits, templates, unlockedSkills, skillDefs) => {
  let updatedHabits = [...currentHabits];
  
  const today = new Date();
  const futureDays = 7; // Look 7 days ahead

  for (let i = 0; i <= futureDays; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    const id = toLocalDateStr(d);
    const name = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

    if (!updatedHabits.find(h => h.id === id)) {
      const newDay = { id, date: name, habits: [] };
      updatedHabits.push(newDay);
    }
  }

  // Sort by date and keep a window
  updatedHabits.sort((a, b) => a.id.localeCompare(b.id));

  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const yesterdayId = toLocalDateStr(yesterday);

  updatedHabits = updatedHabits.filter(h => h.id >= yesterdayId);
  if (updatedHabits.length > 10) updatedHabits = updatedHabits.slice(0, 10);

  const habitsThatShouldExist = skillDefs
    .filter(skill => unlockedSkills.includes(skill.id) && skill.habit)
    .map(skill => ({ id: `h-${skill.id}`, name: skill.habit }));

  updatedHabits = updatedHabits.map(day => {
    const existingIds = new Set(day.habits.map(h => h.id));
    const missingHabits = habitsThatShouldExist.filter(h => !existingIds.has(h.id));
    
    let habitsForDay = [...day.habits];
    if (missingHabits.length > 0) {
      habitsForDay = [...habitsForDay, ...missingHabits.map(h => ({ ...h, done: false }))];
    }
    
    return {
      ...day,
      habits: habitsForDay
    };
  });

  updatedHabits = updatedHabits.map(day => {
    const activeCustomsForDay = templates.filter(t => shouldTemplateBeActiveOnDate(t, day.id));
    const activeCustomIds = new Set(activeCustomsForDay.map(t => t.id));

    const filteredHabits = day.habits.filter(h => {
      if (h.id.startsWith('custom-')) {
        return activeCustomIds.has(h.id);
      }
      return true;
    });

    const nextHabits = filteredHabits.map(h => {
      if (h.id.startsWith('custom-')) {
        const template = activeCustomsForDay.find(t => t.id === h.id);
        if (template) {
          return {
            ...h,
            name: template.name,
            notes: template.notes,
            color: template.color,
            startDate: template.startDate,
            streakGoal: template.streakGoal
          };
        }
      }
      return h;
    });

    const existingIds = new Set(nextHabits.map(h => h.id));
    const missingCustoms = activeCustomsForDay.filter(t => !existingIds.has(t.id));
    
    missingCustoms.forEach(t => {
      nextHabits.push({
        id: t.id,
        name: t.name,
        notes: t.notes,
        color: t.color,
        startDate: t.startDate,
        streakGoal: t.streakGoal,
        done: false
      });
    });

    return {
      ...day,
      habits: nextHabits
    };
  });

  return updatedHabits;
};

export const useStore = create(
  persist(
    (set, get) => ({
      ...initialState,

      setProfile: (newProfile) => set((state) => ({ profile: { ...state.profile, ...newProfile } })),
      setExpenses: (updater) => set((state) => ({ expenses: typeof updater === 'function' ? updater(state.expenses) : updater })),
      // Books recurring expenses that have become due. Past months before the first run stay untouched.
      bookRecurring: () => {
        const { expenses, financeSettings } = get();
        const today = toLocalDateStr();
        const firstRun = !financeSettings?.recurringSince;
        const since = firstRun ? `${today.slice(0, 7)}-01` : financeSettings.recurringSince;
        const current = expenses || [];
        const next = bookRecurringExpenses(firstRun ? retireOldRecurrences(current) : current, today, since);
        if (!firstRun && next === current) return;
        set({ expenses: next, financeSettings: { ...financeSettings, recurringSince: since } });
      },
      setAssets: (updater) => set((state) => ({ assets: typeof updater === 'function' ? updater(state.assets) : updater })),
      setHabits: (updater) => set((state) => ({ habits: typeof updater === 'function' ? updater(state.habits) : updater })),
      setGoals: (updater) => set((state) => ({ goals: typeof updater === 'function' ? updater(state.goals) : updater })),
      setFridge: (updater) => set((state) => ({ fridge: typeof updater === 'function' ? updater(state.fridge) : updater })),
      setTargets: (updater) => set((state) => ({ targets: typeof updater === 'function' ? updater(state.targets) : updater })),
      setSkills: (updater) => set((state) => ({ skills: typeof updater === 'function' ? updater(state.skills) : updater })),
      setBooks: (updater) => set((state) => ({ books: typeof updater === 'function' ? updater(state.books) : updater })),
      setMovies: (updater) => set((state) => ({ movies: typeof updater === 'function' ? updater(state.movies) : updater })),
      setWorkouts: (updater) => set((state) => ({ workouts: typeof updater === 'function' ? updater(state.workouts) : updater })),
      setLanguages: (updater) => set((state) => ({ languages: typeof updater === 'function' ? updater(state.languages) : updater })),
      setTrips: (updater) => set((state) => ({ trips: typeof updater === 'function' ? updater(state.trips) : updater })),
      setJournal: (updater) => set((state) => ({ journal: typeof updater === 'function' ? updater(state.journal) : updater })),
      setEditorFiles: (updater) => set((state) => ({ editorFiles: typeof updater === 'function' ? updater(state.editorFiles) : updater })),
      setTrades: (updater) => set((state) => ({ trades: typeof updater === 'function' ? updater(state.trades) : updater })),
      setCalendarEvents: (updater) => set((state) => ({ calendarEvents: typeof updater === 'function' ? (state.calendarEvents ? updater(state.calendarEvents) : updater([])) : updater })),
      setTimetableBlocks: (updater) => set((state) => ({ timetableBlocks: typeof updater === 'function' ? updater(state.timetableBlocks || []) : updater })),
      setPasswordsVault: (updater) => set((state) => ({ passwordsVault: typeof updater === 'function' ? updater(state.passwordsVault || []) : updater })),
      setMasterPassword: (hash) => set({ masterPasswordHash: hash }),
      setNewsBookmarks: (updater) => set((state) => ({ newsBookmarks: typeof updater === 'function' ? updater(state.newsBookmarks || []) : updater })),
      setCustomNewsFeeds: (updater) => set((state) => ({ customNewsFeeds: typeof updater === 'function' ? updater(state.customNewsFeeds || []) : updater })),
      setNewsSettings: (newSettings) => set((state) => ({ newsSettings: { ...state.newsSettings, ...newSettings } })),
      setNewsHistory: (updater) => set((state) => ({ newsHistory: typeof updater === 'function' ? updater(state.newsHistory || []) : updater })),
      setWatchlist: (updater) => set((state) => ({ watchlist: typeof updater === 'function' ? updater(state.watchlist) : updater })),
      setTradingTrends: (updater) => set((state) => ({ tradingTrends: typeof updater === 'function' ? updater(state.tradingTrends) : updater })),
      setTradingStrategies: (updater) => set((state) => ({ tradingStrategies: typeof updater === 'function' ? updater(state.tradingStrategies) : updater })),
      setTradingAnalyses: (updater) => set((state) => ({ tradingAnalyses: typeof updater === 'function' ? updater(state.tradingAnalyses) : updater })),
      setTradingPlan: (plan) => set({ tradingPlan: plan }),
      setCanvasNodes: (updater) => set((state) => ({ canvasNodes: typeof updater === 'function' ? updater(state.canvasNodes) : updater })),
      setCanvasEdges: (updater) => set((state) => ({ canvasEdges: typeof updater === 'function' ? updater(state.canvasEdges) : updater })),
      setAiKnowledgeBase: (updater) => set((state) => ({ aiKnowledgeBase: typeof updater === 'function' ? updater(state.aiKnowledgeBase) : updater })),
      addKnowledgeDocument: (doc) => set((state) => ({ aiKnowledgeBase: [...(state.aiKnowledgeBase || []), doc] })),
      deleteKnowledgeDocument: (id) => set((state) => ({ aiKnowledgeBase: (state.aiKnowledgeBase || []).filter(d => d.id !== id) })),
      setAutoBackupPath: (path) => set({ autoBackupPath: path }),
      toggleTheme: () => set((state) => ({ theme: state.theme === 'dark' ? 'light' : 'dark' })),
      setAccentColor: (color) => set({ accentColor: color }),
      setGlobalLoading: (updater) => set((state) => ({
        globalLoading: typeof updater === 'function' ? updater(state.globalLoading) : updater
      })),
      setAiSettings: (newSettings) => set((state) => ({
        aiSettings: { ...state.aiSettings, ...newSettings }
      })),
      setDesignSettings: (newSettings) => set((state) => ({
        designSettings: { ...state.designSettings, ...newSettings }
      })),
      setFinanceSettings: (newSettings) => set((state) => ({
        financeSettings: { ...state.financeSettings, ...newSettings }
      })),
      setOverviewSettings: (newSettings) => set((state) => ({
        overviewSettings: { ...state.overviewSettings, ...newSettings }
      })),
      applyDesignPreset: (config) => set((state) => ({
        accentColor: config.accent || state.accentColor,
        designSettings: {
          ...state.designSettings,
          blur: config.blur ?? state.designSettings.blur,
          radius: config.radius ?? state.designSettings.radius,
          isNeon: config.isNeon ?? state.designSettings.isNeon,
          isCompact: config.isCompact ?? state.designSettings.isCompact,
          font: config.font ?? state.designSettings.font,
          template: config.template ?? state.designSettings.template
        }
      })),

      addXP: (amount) => set((state) => {
        const amt = Number(amount) || 0;
        const currentXP = state.profile?.xp || 0;

        // Apply current rank multiplier for positive XP gains
        const currentRankDetails = calculateRank(currentXP).currentRank;
        const multiplier = currentRankDetails?.multiplier || 1.0;
        const multipliedAmt = amt > 0 ? Math.round(amt * multiplier) : amt;
        const newXP = Math.max(0, currentXP + multipliedAmt);

        let rankUpEvent = null;

        if (amt > 0) {
          try {
            const oldRank = calculateRank(currentXP).currentRank;
            const newRank = calculateRank(newXP).currentRank;
            if (oldRank.rank !== newRank.rank) {
              playLevelUpSound();
              rankUpEvent = {
                oldRank,
                newRank,
                timestamp: Date.now()
              };
            } else {
              playXPChime();
            }
          } catch (e) {
            console.debug('XP sound error:', e);
          }
        }

        return {
          profile: { ...state.profile, xp: newXP },
          ...(rankUpEvent ? { recentRankUp: rankUpEvent } : {})
        };
      }),

      setXP: (newXp) => set((state) => ({
        profile: { ...state.profile, xp: Math.max(0, Number(newXp) || 0) }
      })),

      dismissRankUp: () => set({ recentRankUp: null }),

      startQuest: (skillId, duration) => set((state) => ({
        activeQuests: [...state.activeQuests, { skillId, progress: 0, total: duration }]
      })),

      updateQuestProgress: (skillId) => set((state) => {
        const quest = state.activeQuests.find(q => q.skillId === skillId);
        if (!quest) return {};

        const newProgress = quest.progress + 1;
        if (newProgress >= quest.total) {
          return {
            activeQuests: state.activeQuests.filter(q => q.skillId !== skillId),
            skills: state.skills.includes(skillId) ? state.skills : [...state.skills, skillId]
          };
        }

        return {
          activeQuests: state.activeQuests.map(q =>
            q.skillId === skillId ? { ...q, progress: newProgress } : q
          )
        };
      }),

      completeQuest: (skillId) => set((state) => ({
        activeQuests: state.activeQuests.filter(q => q.skillId !== skillId),
        skills: state.skills.includes(skillId) ? state.skills : [...state.skills, skillId]
      })),

      addCustomHabitTemplate: (template) => set((state) => {
        const nextTemplates = [...(state.customHabitTemplates || []), template];
        const nextHabits = syncHabitsInternal(state.habits, nextTemplates, state.skills, []);
        return {
          customHabitTemplates: nextTemplates,
          habits: nextHabits
        };
      }),
      removeCustomHabitTemplate: (id) => set((state) => {
        const nextTemplates = (state.customHabitTemplates || []).filter(t => t.id !== id);
        const nextHabits = syncHabitsInternal(state.habits, nextTemplates, state.skills, []);
        return {
          customHabitTemplates: nextTemplates,
          habits: nextHabits
        };
      }),
      updateCustomHabitTemplate: (id, updatedFields) => set((state) => {
        const nextTemplates = (state.customHabitTemplates || []).map(t => t.id === id ? { ...t, ...updatedFields } : t);
        const nextHabits = syncHabitsInternal(state.habits, nextTemplates, state.skills, []);
        return {
          customHabitTemplates: nextTemplates,
          habits: nextHabits
        };
      }),

      syncHabits: (skillDefs) => set((state) => {
        let templates = state.customHabitTemplates || [];
        let needsMigrationUpdate = false;
        if (templates.length === 0) {
          const seenIds = new Set();
          (state.habits || []).forEach(day => {
            (day.habits || []).forEach(h => {
              if (h.id.startsWith('custom-') && !seenIds.has(h.id)) {
                seenIds.add(h.id);
                templates.push({
                  id: h.id,
                  name: h.name,
                  notes: h.notes || '',
                  color: h.color || 'blue',
                  repeat: 'Daily',
                  weekdays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
                  createdAt: new Date().toISOString(),
                  startDate: toLocalDateStr(),
                  streakGoal: null
                });
              }
            });
          });
          if (templates.length > 0) {
            needsMigrationUpdate = true;
          }
        }
        
        const nextHabits = syncHabitsInternal(state.habits, templates, state.skills, skillDefs);
        const habitsChanged = JSON.stringify(state.habits) !== JSON.stringify(nextHabits);
        
        if (habitsChanged || needsMigrationUpdate) {
          return {
            customHabitTemplates: templates,
            habits: nextHabits
          };
        }
        return {};
      }),

      // userData must not contain the password; the hash is passed separately.
      register: (userData, appLockHash) => set((state) => ({
        profile: { ...state.profile, ...userData, password: '' },
        appLockHash,
        isAuthenticated: true
      })),
      unlockApp: () => set({ isAuthenticated: true }),
      lockApp: () => set({ isAuthenticated: false }),
      logout: () => set({ isAuthenticated: false }),
      setAppLockHash: (hash) => set((state) => ({
        appLockHash: hash,
        profile: { ...state.profile, password: '' }
      })),
      setAppLockSettings: (partial) => set((state) => ({
        appLockSettings: { ...EMPTY_STATE.appLockSettings, ...(state.appLockSettings || {}), ...partial }
      })),

      resetAllData: () => set(EMPTY_STATE)
    }),
    {
      name: 'life_os_storage',
      storage: createProfileImageStorage(),
      // isAuthenticated is never saved, so the app always starts locked.
      partialize: (state) => {
        const { globalLoading: _globalLoading, isAuthenticated: _isAuthenticated, ...persisted } = state;
        return persisted;
      },
      // Older saves may contain a stale loading overlay or a saved "logged in" flag
      merge: (persisted, current) => ({
        ...current,
        ...(persisted || {}),
        globalLoading: null,
        isAuthenticated: false
      })
    }
  )
);

// Resolves once the persisted state has been loaded from disk.
export const whenHydrated = () => new Promise((resolve) => {
  if (useStore.persist.hasHydrated()) {
    resolve();
    return;
  }
  const unsub = useStore.persist.onFinishHydration(() => {
    unsub();
    resolve();
  });
});

// Old versions stored the app password in plaintext (profile.password).
// Replace it with a PBKDF2 hash and delete the plaintext. Also clears plaintext
// that came back through an old backup/sync import.
export const migrateLegacyAppPassword = async () => {
  const { profile, appLockHash } = useStore.getState();
  const plain = profile?.password;
  if (!plain) return;
  if (appLockHash) {
    useStore.setState((s) => ({ profile: { ...s.profile, password: '' } }));
    return;
  }
  try {
    // setupMaster has no minimum length, so short legacy passwords keep working
    const { hashString } = await setupMaster(plain);
    // Only apply if nothing changed meanwhile (e.g. the user unlocked and migrated already)
    const current = useStore.getState();
    if (current.profile?.password === plain && !current.appLockHash) {
      current.setAppLockHash(hashString);
    }
  } catch (e) {
    console.error('App password migration failed:', e);
  }
};

whenHydrated().then(() => {
  migrateLegacyAppPassword();
  // Clear the legacy "stay logged in" flag
  try { localStorage.removeItem('os_is_authenticated'); } catch { /* ignore */ }
  // Data now lives in IndexedDB -> drop the old per-key localStorage copies
  if (persistentStorage.lastSource === 'idb') {
    legacyKeysRead.forEach((key) => {
      try { localStorage.removeItem(key); } catch { /* ignore */ }
    });
  }
  // Ask the browser not to evict the database (important for the PWA)
  requestPersistentStorage();
});

useStore.subscribe((state) => {
  window.__EOM_STORE_STATE__ = state;
});

// Tell the user (once per session) when data could not be saved, instead of failing silently
let storageErrorShown = false;
onStorageError((error) => {
  if (storageErrorShown) return;
  storageErrorShown = true;
  const quota = error && error.name === 'QuotaExceededError';
  alert(quota
    ? '⚠️ E.O.M could not save your latest changes: device storage is full. Free up space or remove large images, then export a backup.'
    : '⚠️ E.O.M could not save your latest changes. Please export a backup in Profile Settings to be safe.');
});

// Electron auto-backup: reuses the committed string and writes at most every 5 s.
const AUTO_BACKUP_DELAY_MS = 5000;
let autoBackupTimer = null;
let autoBackupLastWritten = null;
onPersisted((name) => {
  if (name !== 'life_os_storage' && name !== imagesKey('life_os_storage')) return;
  const { autoBackupPath } = useStore.getState();
  if (!autoBackupPath || !window.electronAPI || !window.electronAPI.autoBackupSave) return;
  if (autoBackupTimer) return;
  autoBackupTimer = setTimeout(async () => {
    autoBackupTimer = null;
    const main = getLastPersisted('life_os_storage');
    if (!main) return;
    // The backup file stays self-contained: images are merged back in.
    let data;
    try {
      data = JSON.stringify(mergeImages(JSON.parse(main), getLastPersisted(imagesKey('life_os_storage'))));
    } catch {
      return;
    }
    const path = useStore.getState().autoBackupPath;
    if (!path || data === autoBackupLastWritten) return;
    try {
      const ok = await window.electronAPI.autoBackupSave(path, data);
      if (ok) autoBackupLastWritten = data;
    } catch (e) {
      console.error('Auto backup failed:', e);
    }
  }, AUTO_BACKUP_DELAY_MS);
});

try {
  window.__EOM_STORE_STATE__ = useStore.getState();
} catch {
  void 0;
}
