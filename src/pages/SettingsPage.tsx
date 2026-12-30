import { useEffect, useState } from 'react';
import { useApp } from '../contexts/AppContext.tsx';
import { LANGUAGE_OPTIONS } from '../lib/i18n.ts';
import { AppShell } from '../components/AppShell.tsx';
import type { LanguageCode, ThemeMode } from '../types/models.ts';

export function SettingsPage() {
  const { user, profile, language, theme, refreshProfile, notify, t } = useApp();
  const [fullName, setFullName] = useState(profile?.fullName ?? user?.displayName ?? '');
  const [prefLang, setPrefLang] = useState<LanguageCode>(language);
  const [prefTheme, setPrefTheme] = useState<ThemeMode>(theme);
  const [inApp, setInApp] = useState(profile?.notificationPrefs?.inApp ?? true);
  const [push, setPush] = useState(profile?.notificationPrefs?.push ?? false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile) {
      setFullName(profile.fullName);
      setPrefLang(profile.preferredLanguage);
      setPrefTheme(profile.theme);
      setInApp(profile.notificationPrefs?.inApp ?? true);
      setPush(profile.notificationPrefs?.push ?? false);
    }
  }, [profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await refreshProfile({
        fullName,
        preferredLanguage: prefLang,
        theme: prefTheme,
        notificationPrefs: {
          inApp,
          push,
          email: false,
          dailyDigestTime: profile?.notificationPrefs?.dailyDigestTime ?? '09:00',
        },
      });
      notify(t('set.savedToast'), 'success');
    } catch {
      notify('Could not save preferences.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell title={t('set.title')} subtitle={t('set.subtitle')}>
      <form onSubmit={(e) => void handleSave(e)} className="max-w-2xl space-y-6">
        <section className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1917] p-6 space-y-4">
          <h2 className="text-base font-semibold">{t('set.profile')}</h2>
          <div>
            <label className="block text-xs text-stone-500 mb-1">{t('set.fullName')}</label>
            <input
              type="text"
              maxLength={120}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-stone-200 dark:border-stone-700 bg-transparent px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-1">{t('set.email')}</label>
            <input
              type="email"
              readOnly
              value={profile?.email ?? user?.email ?? ''}
              className="w-full rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900 px-3 py-2 text-sm text-stone-500"
            />
          </div>
        </section>

        <section className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1917] p-6 space-y-4">
          <h2 className="text-base font-semibold">{t('set.language')} & {t('set.theme')}</h2>
          <div>
            <label className="block text-xs text-stone-500 mb-2">{t('set.language')}</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {LANGUAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setPrefLang(opt.code)}
                  className={`py-2.5 px-3 text-sm font-medium rounded-lg border transition-colors ${
                    prefLang === opt.code
                      ? 'border-[#6D28D9] bg-[#F3EFFF] text-[#5B21B6] dark:bg-[#2B2242] dark:text-[#DDD6FE] dark:border-[#A78BFA]'
                      : 'border-stone-200 dark:border-stone-700'
                  }`}
                >
                  {opt.native}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs text-stone-500 mb-2">{t('set.theme')}</label>
            <div className="flex gap-2">
              {(['light', 'dark'] as ThemeMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPrefTheme(mode)}
                  className={`px-5 py-2 text-sm font-medium rounded-lg border ${
                    prefTheme === mode
                      ? 'border-[#6D28D9] bg-[#F3EFFF] text-[#5B21B6] dark:bg-[#2B2242] dark:text-[#DDD6FE] dark:border-[#A78BFA]'
                      : 'border-stone-200 dark:border-stone-700'
                  }`}
                >
                  {mode === 'light' ? t('set.light') : t('set.dark')}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1917] p-6 space-y-3">
          <h2 className="text-base font-semibold">{t('set.notifications')}</h2>
          <label className="flex items-center justify-between py-2 text-sm">
            <span>In-app notifications</span>
            <input type="checkbox" checked={inApp} onChange={(e) => setInApp(e.target.checked)} className="w-4 h-4 accent-[#6D28D9]" />
          </label>
          <label className="flex items-center justify-between py-2 text-sm">
            <span>Browser push alerts</span>
            <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} className="w-4 h-4 accent-[#6D28D9]" />
          </label>
        </section>

        <button
          type="submit"
          disabled={saving}
          className="px-6 py-2.5 text-sm font-medium rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white disabled:opacity-60"
        >
          {saving ? t('common.loading') : t('set.saveChanges')}
        </button>
      </form>
    </AppShell>
  );
}
