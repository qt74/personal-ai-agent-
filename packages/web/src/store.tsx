import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
} from 'react';
import type {
  Activity,
  ArabicVariant,
  Bilingual,
  Locale,
  OfficeSnapshot,
  ServerEvent,
} from '@ai-os/shared';
import { DIRECTION, t as translate } from '@ai-os/shared';
import { connectEvents, getToken, type ConnectionState } from './api.js';

/**
 * Single live store. The snapshot arrives once on connect and is then patched
 * by incremental events — the UI never polls, so running the office costs
 * nothing while you watch it.
 */

type State = { snapshot: OfficeSnapshot | null };

function upsert<T>(list: T[], item: T, key: (x: T) => string): T[] {
  const i = list.findIndex((x) => key(x) === key(item));
  if (i === -1) return [item, ...list];
  const next = [...list];
  next[i] = item;
  return next;
}

const MAX_ACTIVITY = 200;

function reduce(state: State, event: ServerEvent): State {
  if (event.type === 'snapshot') return { snapshot: event.data };
  const s = state.snapshot;
  if (!s) return state;

  switch (event.type) {
    case 'activity': {
      const activity: Activity[] = [...s.activity, event.data].slice(-MAX_ACTIVITY);
      return { snapshot: { ...s, activity } };
    }
    case 'task':
      return { snapshot: { ...s, tasks: upsert(s.tasks, event.data, (x) => x.id) } };
    case 'runtime':
      return {
        snapshot: { ...s, runtime: upsert(s.runtime, event.data, (x) => x.employeeId) },
      };
    case 'settings':
      return {
        snapshot: { ...s, settings: upsert(s.settings, event.data, (x) => x.employeeId) },
      };
    case 'approval':
      return { snapshot: { ...s, approvals: upsert(s.approvals, event.data, (x) => x.id) } };
    case 'memory':
      return { snapshot: { ...s, memories: upsert(s.memories, event.data, (x) => x.id) } };
    case 'budget':
      return { snapshot: { ...s, budget: event.data } };
    case 'connector':
      return { snapshot: { ...s, connectors: upsert(s.connectors, event.data, (x) => x.id) } };
    case 'skill':
      return { snapshot: { ...s, skills: upsert(s.skills, event.data, (x) => x.id) } };
    case 'health':
      return { snapshot: { ...s, health: event.data } };
    case 'chat':
      return state; // chat is held locally by the panel that owns it
    default:
      return state;
  }
}

interface StoreValue {
  snapshot: OfficeSnapshot | null;
  connection: ConnectionState;
  reconnect: () => void;
}

const StoreContext = createContext<StoreValue>({
  snapshot: null,
  connection: 'connecting',
  reconnect: () => undefined,
});

export function StoreProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const [state, dispatch] = useReducer(reduce, { snapshot: null });
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    if (!getToken()) {
      setConnection('unauthorized');
      return;
    }
    return connectEvents(dispatch, setConnection);
  }, [epoch]);

  const value = useMemo<StoreValue>(
    () => ({
      snapshot: state.snapshot,
      connection,
      reconnect: () => setEpoch((e) => e + 1),
    }),
    [state.snapshot, connection],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  return useContext(StoreContext);
}

// ---------------------------------------------------------------------------
// Locale
// ---------------------------------------------------------------------------

interface LocaleValue {
  locale: Locale;
  variant: ArabicVariant;
  dir: 'ltr' | 'rtl';
  setLocale: (l: Locale) => void;
  /** Resolve a bilingual string in the active locale. */
  s: (value: Bilingual) => string;
}

const LocaleContext = createContext<LocaleValue>({
  locale: 'en',
  variant: 'ar-QA',
  dir: 'ltr',
  setLocale: () => undefined,
  s: (v) => v.en,
});

const LOCALE_KEY = 'ai-os-locale';

export function LocaleProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const [locale, setLocaleState] = useState<Locale>(
    () => ((localStorage.getItem(LOCALE_KEY) as Locale) ?? 'en'),
  );
  // Qatari Arabic is preferred wherever a string provides it.
  const variant: ArabicVariant = 'ar-QA';

  const setLocale = useCallback((l: Locale) => {
    localStorage.setItem(LOCALE_KEY, l);
    setLocaleState(l);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = DIRECTION[locale];
  }, [locale]);

  const value = useMemo<LocaleValue>(
    () => ({
      locale,
      variant,
      dir: DIRECTION[locale],
      setLocale,
      s: (v: Bilingual) => translate(v, locale, variant),
    }),
    [locale, setLocale],
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleValue {
  return useContext(LocaleContext);
}
