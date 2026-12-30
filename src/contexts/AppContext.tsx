import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, getFriendlyErrorMessage, signInWithGoogle, signOutUser } from '../lib/firebase.ts';
import {
  createNotification,
  fetchOrCreateProfile,
  listNotifications,
  listReminders,
  updateProfileDoc,
  updateReminderDoc,
} from '../lib/firestoreApi.ts';
import { translate } from '../lib/i18n.ts';
import type { LanguageCode, ThemeMode, UserProfile } from '../types/models.ts';

interface ToastMessage {
  id: string;
  message: string;
  tone: 'success' | 'error' | 'info';
}

interface AppContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  signingIn: boolean;
  language: LanguageCode;
  theme: ThemeMode;
  unreadCount: number;
  setLanguage: (lang: LanguageCode) => Promise<void>;
  setTheme: (mode: ThemeMode) => Promise<void>;
  toggleTheme: () => Promise<void>;
  refreshProfile: (patch?: Partial<UserProfile>) => Promise<void>;
  refreshUnreadCount: () => Promise<void>;
  loginWithGoogle: () => Promise<User | null>;
  logout: () => Promise<void>;
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  t: (key: string) => string;
}

const AppContext = createContext<AppContextValue | null>(null);

const LANG_KEY = 'dreavique_lang';
const THEME_KEY = 'dreavique_theme';

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [language, setLanguageState] = useState<LanguageCode>(() => {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'te' || saved === 'hi' || saved === 'ta') return saved;
    return 'en';
  });

  const [theme, setThemeState] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    return 'light';
  });

  const reminderCheckedFor = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.lang = language;
    localStorage.setItem(LANG_KEY, language);
  }, [language]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  const notify = useCallback((message: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
  }, []);

  const refreshUnreadCount = useCallback(async () => {
    if (!auth.currentUser) {
      setUnreadCount(0);
      return;
    }
    try {
      const items = await listNotifications(auth.currentUser.uid);
      setUnreadCount(items.filter((n) => !n.isRead).length);
    } catch {
      // ignore badge fetch errors
    }
  }, []);

  const processDueReminders = useCallback(async (uid: string) => {
    try {
      const reminders = await listReminders(uid);
      const now = new Date();
      const todayStr = now.toISOString().slice(0, 10);
      const currentHM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const dayOfWeek = now.getDay();

      let createdAny = false;
      for (const rem of reminders) {
        if (!rem.isActive) continue;
        let isDue = false;
        let triggerKey = '';

        if (rem.frequency === 'daily') {
          if (rem.reminderTime <= currentHM && rem.reminderDate <= todayStr) {
            isDue = true;
            triggerKey = `daily_${todayStr}`;
          }
        } else if (rem.frequency === 'weekly') {
          const remDay = new Date(`${rem.reminderDate}T00:00:00`).getDay();
          if (remDay === dayOfWeek && rem.reminderTime <= currentHM && rem.reminderDate <= todayStr) {
            isDue = true;
            triggerKey = `weekly_${todayStr}`;
          }
        } else {
          if (rem.reminderDate === todayStr && rem.reminderTime <= currentHM) {
            isDue = true;
            triggerKey = `once_${todayStr}`;
          }
        }

        if (isDue && rem.lastTriggeredKey !== triggerKey) {
          await createNotification(uid, {
            title: rem.title,
            message: rem.message || 'Time for your scheduled goal check-in.',
            type: 'reminder',
            isRead: false,
            relatedId: rem.goalId || rem.id,
          });
          await updateReminderDoc(uid, rem.id, {
            lastTriggeredKey: triggerKey,
            ...(rem.frequency === 'once' ? { isActive: false } : {}),
          });
          createdAny = true;

          if (
            rem.notificationType === 'push' &&
            typeof window !== 'undefined' &&
            'Notification' in window &&
            Notification.permission === 'granted'
          ) {
            try {
              new Notification(`DREAVIQUE · ${rem.title}`, {
                body: rem.message || 'Scheduled reminder check-in',
              });
            } catch {
              // ignore browser push errors in restricted iframes
            }
          }
        }
      }
      if (createdAny) {
        await refreshUnreadCount();
      }
    } catch {
      // silent background check
    }
  }, [refreshUnreadCount]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        try {
          const prof = await fetchOrCreateProfile({
            uid: firebaseUser.uid,
            email: firebaseUser.email ?? '',
            fullName: firebaseUser.displayName ?? 'Dreamer',
            avatarUrl: firebaseUser.photoURL ?? '',
            defaultLang: language,
            defaultTheme: theme,
          });
          setProfile(prof);
          setLanguageState(prof.preferredLanguage);
          setThemeState(prof.theme);
          await refreshUnreadCount();
          if (reminderCheckedFor.current !== firebaseUser.uid) {
            reminderCheckedFor.current = firebaseUser.uid;
            void processDueReminders(firebaseUser.uid);
          }
        } catch (err) {
          notify(getFriendlyErrorMessage(err, 'Could not load your profile.'), 'error');
        }
      } else {
        setProfile(null);
        setUnreadCount(0);
        reminderCheckedFor.current = null;
      }
      setAuthReady(true);
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setLanguage = useCallback(
    async (lang: LanguageCode) => {
      setLanguageState(lang);
      if (user) {
        setProfile((prev) => (prev ? { ...prev, preferredLanguage: lang } : prev));
        try {
          await updateProfileDoc(user.uid, { preferredLanguage: lang });
        } catch (err) {
          notify(getFriendlyErrorMessage(err), 'error');
        }
      }
    },
    [user, notify],
  );

  const setTheme = useCallback(
    async (mode: ThemeMode) => {
      setThemeState(mode);
      if (user) {
        setProfile((prev) => (prev ? { ...prev, theme: mode } : prev));
        try {
          await updateProfileDoc(user.uid, { theme: mode });
        } catch {
          // keep local toggle responsive
        }
      }
    },
    [user],
  );

  const toggleTheme = useCallback(async () => {
    await setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  const refreshProfile = useCallback(
    async (patch?: Partial<UserProfile>) => {
      if (!user) return;
      if (patch) {
        await updateProfileDoc(user.uid, patch);
        setProfile((prev) => (prev ? { ...prev, ...patch, updatedAt: new Date().toISOString() } : prev));
        if (patch.preferredLanguage) setLanguageState(patch.preferredLanguage);
        if (patch.theme) setThemeState(patch.theme);
      }
    },
    [user],
  );

  const loginWithGoogle = useCallback(async () => {
    setSigningIn(true);
    try {
      const cred = await signInWithGoogle();
      notify('Welcome to DREAVIQUE.', 'success');
      return cred.user;
    } catch (err) {
      notify(getFriendlyErrorMessage(err, 'Google sign-in failed.'), 'error');
      return null;
    } finally {
      setSigningIn(false);
    }
  }, [notify]);

  const logout = useCallback(async () => {
    await signOutUser();
    setProfile(null);
    notify('Signed out.', 'info');
  }, [notify]);

  const t = useCallback((key: string) => translate(language, key), [language]);

  const value = useMemo<AppContextValue>(
    () => ({
      user,
      profile,
      authReady,
      signingIn,
      language,
      theme,
      unreadCount,
      setLanguage,
      setTheme,
      toggleTheme,
      refreshProfile,
      refreshUnreadCount,
      loginWithGoogle,
      logout,
      notify,
      t,
    }),
    [
      user,
      profile,
      authReady,
      signingIn,
      language,
      theme,
      unreadCount,
      setLanguage,
      setTheme,
      toggleTheme,
      refreshProfile,
      refreshUnreadCount,
      loginWithGoogle,
      logout,
      notify,
      t,
    ],
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      {/* Subtle toast stack */}
      <div className="fixed bottom-5 right-5 z-[100] flex flex-col gap-2 pointer-events-none no-print">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto rounded-lg border px-4 py-2.5 text-sm font-medium shadow-md transition-all ${
              toast.tone === 'error'
                ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100'
                : toast.tone === 'success'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100'
                  : 'border-stone-200 bg-white text-stone-800 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100'
            }`}
          >
            {toast.message}
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
