'use client';

import { useAuth } from '@/features/providers/auth-provider';
import { defaultLocale, locales, type Locale } from '@/i18n/config';
import { getExplicitLocale, LOCALE_CHANGE_EVENT } from '@/i18n/locale';
import { useCallback, useEffect, useState } from 'react';

/** The browser-stored locale choice. There is no profile to save it to any more. */
const STORED_LOCALE_KEY = 'kortix-locale';

export function useLanguage() {
  // Use AuthProvider's user to avoid unnecessary getUser calls
  const { user } = useAuth();
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  const [isChanging, setIsChanging] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  // Load locale on mount. The stored choice wins; only profile metadata can
  // switch away from English, and there is no profile any more.
  useEffect(() => {
    let mounted = true;

    let stored: Locale | null = null;
    try {
      const raw = window.localStorage.getItem(STORED_LOCALE_KEY);
      stored = raw && (locales as readonly string[]).includes(raw) ? (raw as Locale) : null;
    } catch {
      stored = null;
    }
    const storedLocale = stored ?? getExplicitLocale(user);
    if (mounted) {
      setLocale(storedLocale);
      setIsLoading(false);
    }

    return () => {
      mounted = false;
    };
  }, [user]);

  // Listen for locale changes from other components
  useEffect(() => {
    const handleLocaleChange = (e: CustomEvent<Locale>) => {
      const newLocale = e.detail;
      if (newLocale !== locale) {
        setLocale(newLocale);
        setIsChanging(false);
      }
    };

    window.addEventListener(LOCALE_CHANGE_EVENT as any, handleLocaleChange as EventListener);

    return () => {
      window.removeEventListener(LOCALE_CHANGE_EVENT as any, handleLocaleChange as EventListener);
    };
  }, [locale]);

  const setLanguage = useCallback(
    async (newLocale: Locale) => {
      if (newLocale === locale) return;

      setIsChanging(true);

      if (!user) {
        setLocale(defaultLocale);
        setIsChanging(false);
        return;
      }

      try {
        window.localStorage.setItem(STORED_LOCALE_KEY, newLocale);
      } catch {
        // Private mode: the in-memory choice still applies for this document.
      }

      // Update local state immediately
      setLocale(newLocale);

      // Dispatch custom event to notify I18nProvider and other components
      const event = new CustomEvent(LOCALE_CHANGE_EVENT, { detail: newLocale });
      window.dispatchEvent(event);

      // Reset changing state after a brief delay
      setTimeout(() => {
        setIsChanging(false);
      }, 100);
    },
    [locale, user],
  );

  return {
    locale,
    setLanguage,
    availableLanguages: locales,
    isChanging,
    isLoading,
  };
}
