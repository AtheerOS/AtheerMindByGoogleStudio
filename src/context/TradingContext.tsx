import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  loadCloudPreferences,
  saveCloudPreferences,
  signInWithGooglePopup,
  signOutFirebase,
  subscribeToFirebaseAuth,
} from '../lib/firebase.ts';
import {
  ApiAuthError,
  api,
  getOperatorToken,
  playAudioCue,
  setOperatorToken,
} from '../services/apiClient.ts';
import type {
  BrokerAccount,
  CandleResolution,
  MarketQuote,
  Position,
  ScreenId,
  WorkstationSnapshot,
} from '../types/trading.ts';

export interface ToastMessage {
  id: string;
  kind: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
  title: string;
  detail?: string;
}

interface TradingContextValue {
  snapshot: WorkstationSnapshot | null;
  loading: boolean;
  wsConnected: boolean;
  screen: ScreenId;
  setScreen: (screen: ScreenId) => void;
  selectedEpic: string;
  setSelectedEpic: (epic: string) => void;
  selectedResolution: CandleResolution;
  setSelectedResolution: (res: CandleResolution) => void;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  zenMode: boolean;
  setZenMode: (enabled: boolean) => void;
  toggleZenMode: () => void;
  isOperatorAuthenticated: boolean;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  toasts: ToastMessage[];
  notify: (kind: ToastMessage['kind'], title: string, detail?: string) => void;
  refreshSnapshot: () => Promise<void>;
  runAction: <T>(fn: () => Promise<T>, successTitle?: string) => Promise<T | null>;
  safeCopyText: (label: string, text: string) => Promise<void>;
  logoutOperator: () => Promise<void>;
  firebaseUser: User | null;
  firebaseAuthReady: boolean;
  signInGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
}

const TradingContext = createContext<TradingContextValue | null>(null);

export function TradingProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<WorkstationSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [screen, setScreen] = useState<ScreenId>('overview');
  const [selectedEpic, setSelectedEpic] = useState('GOLD');
  const [selectedResolution, setSelectedResolution] = useState<CandleResolution>('MINUTE_15');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [zenMode, setZenMode] = useState(false);
  const [isOperatorAuthenticated, setIsOperatorAuthenticated] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const pendingRetryRef = useRef<{ fn: () => Promise<unknown>; successTitle?: string } | null>(null);
  const audioAlertsRef = useRef(snapshot?.audioAlerts);
  audioAlertsRef.current = snapshot?.audioAlerts;
  const lastCloudPrefsKeyRef = useRef<string>('');

  const notify = useCallback(
    (kind: ToastMessage['kind'], title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [{ id, kind, title, detail }, ...prev].slice(0, 4));
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  // Sync Tailwind .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const toggleZenMode = useCallback(() => {
    setZenMode((prev) => !prev);
  }, []);

  // Subscribe to Firebase Auth & hydrate cloud user preferences once per session
  useEffect(() => {
    const unsub = subscribeToFirebaseAuth((user) => {
      setFirebaseUser(user);
      setFirebaseAuthReady(true);
      if (user && user.emailVerified) {
        void loadCloudPreferences(user.uid)
          .then((prefs) => {
            if (!prefs) return;
            setTheme(prefs.theme);
            if (prefs.defaultEpic) setSelectedEpic(prefs.defaultEpic);
            if (prefs.defaultResolution) setSelectedResolution(prefs.defaultResolution);
          })
          .catch(() => {});
      }
    });
    return unsub;
  }, []);

  const signInGoogle = useCallback(async () => {
    try {
      const user = await signInWithGooglePopup();
      notify('SUCCESS', 'Google Cloud Sync connected', user.email ?? user.uid);
    } catch (err) {
      notify('ERROR', 'Google Sign-In failed', err instanceof Error ? err.message : String(err));
    }
  }, [notify]);

  const signOutGoogle = useCallback(async () => {
    try {
      await signOutFirebase();
      notify('INFO', 'Google Cloud Sync disconnected');
    } catch (err) {
      notify('ERROR', 'Sign out failed', err instanceof Error ? err.message : String(err));
    }
  }, [notify]);

  // Debounced cloud sync of non-secret UI preferences (>= 1500ms, skip no-op writes)
  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUser || !firebaseUser.emailVerified || !snapshot) return;
    const payload = {
      theme,
      defaultEnvironment: snapshot.activeEnvironment,
      defaultEpic: selectedEpic,
      defaultResolution: selectedResolution,
      compactDensity: snapshot.preferences.density === 'compact',
      audioMuted: Boolean(snapshot.audioAlerts.muted),
      masterVolume: Number(snapshot.audioAlerts.masterVolume ?? 65),
    };
    const key = JSON.stringify(payload);
    if (key === lastCloudPrefsKeyRef.current) return;

    const timer = setTimeout(() => {
      lastCloudPrefsKeyRef.current = key;
      void saveCloudPreferences(firebaseUser.uid, payload).catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [
    firebaseAuthReady,
    firebaseUser,
    theme,
    selectedEpic,
    selectedResolution,
    snapshot,
  ]);

  const refreshSnapshot = useCallback(async () => {
    try {
      const data = await api.getSnapshot();
      setSnapshot(data);
      setIsOperatorAuthenticated(true);
    } catch (err) {
      if (err instanceof ApiAuthError) {
        setOperatorToken(null);
        setSnapshot(null);
        setIsOperatorAuthenticated(false);
        setAuthModalOpen(true);
      } else {
        notify('ERROR', 'Failed to refresh workstation state', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (!getOperatorToken()) {
      setIsOperatorAuthenticated(false);
      setAuthModalOpen(true);
      setLoading(false);
      return;
    }
    refreshSnapshot();
  }, [refreshSnapshot]);

  // Keep selectedEpic aligned with real instruments
  useEffect(() => {
    if (!snapshot || snapshot.instruments.length === 0) return;
    const exists = snapshot.instruments.some((i) => i.brokerEpic === selectedEpic);
    if (!exists) {
      const preferred =
        snapshot.instruments.find((i) => i.inWatchlist) ?? snapshot.instruments[0];
      if (preferred) {
        setSelectedEpic(preferred.brokerEpic);
      }
    }
  }, [snapshot, selectedEpic]);

  // WebSocket live tick & event stream using Sec-WebSocket-Protocol subprotocol (never ?token= URL query)
  useEffect(() => {
    const token = getOperatorToken();
    if (!isOperatorAuthenticated || !token) {
      setWsConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const currentToken = getOperatorToken();
      if (!currentToken) {
        setWsConnected(false);
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`, ['atheer-auth', currentToken]);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = (ev) => {
        setWsConnected(false);
        if (ev.code === 4001) {
          setOperatorToken(null);
          setIsOperatorAuthenticated(false);
          setSnapshot(null);
          setAuthModalOpen(true);
          return;
        }
        if (!disposed) {
          reconnectTimer = setTimeout(connect, 2500);
        }
      };
      ws.onerror = () => {
        setWsConnected(false);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as {
            type: string;
            quotes?: MarketQuote[];
            accounts?: BrokerAccount[];
            positions?: Position[];
          };
          if (msg.type === 'TICK' && msg.quotes) {
            setSnapshot((prev) => {
              if (!prev) return prev;
              const nextQuotes = { ...prev.quotes };
              for (const q of msg.quotes!) {
                nextQuotes[q.brokerEpic] = q;
              }
              const openMap = new Map((msg.positions ?? []).map((p) => [p.positionId, p]));
              const nextPositions = prev.positions.map((p) => openMap.get(p.positionId) ?? p);
              return {
                ...prev,
                quotes: nextQuotes,
                accounts: msg.accounts ?? prev.accounts,
                positions: nextPositions,
              };
            });
          } else if (msg.type === 'POSITION_CLOSED' && msg.positions && msg.positions.length > 0) {
            for (const p of msg.positions) {
              const pnl = p.realizedPnl ?? 0;
              notify(
                pnl >= 0 ? 'SUCCESS' : 'WARNING',
                `Position Closed ${p.brokerEpic}`,
                `${p.direction} ${p.size} closed @ ${p.closePrice ?? 'market'} (${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)})`
              );
            }
            const audio = audioAlertsRef.current;
            if (audio && !audio.muted && audio.orderFilledSound) {
              const hasTpWin = msg.positions.some((p) => (p.realizedPnl ?? 0) > 0);
              playAudioCue(hasTpWin ? 'TP' : 'FILL', audio.masterVolume);
            }
            refreshSnapshot();
          } else if (msg.type === 'SNAPSHOT_UPDATED') {
            refreshSnapshot();
          }
        } catch {
          // Ignore malformed WS message
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [isOperatorAuthenticated, notify, refreshSnapshot]);

  // Harmonic alerts for newly arrived Co-Pilot proposals, Risk Breakers, or Break-Even locks
  const prevAudioMarkersRef = useRef<{
    pendingCoPilotCount: number;
    cooldownUntilMs: number;
    supervisionEventId: string | null;
  }>({ pendingCoPilotCount: 0, cooldownUntilMs: 0, supervisionEventId: null });

  useEffect(() => {
    if (!snapshot) return;
    const audio = snapshot.audioAlerts;
    const pendingCount = (snapshot.coPilotProposals ?? []).filter((p) => p.status === 'PENDING').length;
    const cooldownUntilMs = snapshot.skillRuntime?.cooldownUntilMs ?? 0;
    const latestSupervision = snapshot.positionSupervisionEvents?.[0] ?? null;

    const prev = prevAudioMarkersRef.current;
    if (audio && !audio.muted) {
      if (pendingCount > prev.pendingCoPilotCount && audio.signalGeneratedSound) {
        playAudioCue('COPILOT', audio.masterVolume);
      } else if (cooldownUntilMs > prev.cooldownUntilMs && cooldownUntilMs > Date.now() && audio.riskViolationSound) {
        playAudioCue('RISK_BREAKER', audio.masterVolume);
      } else if (
        latestSupervision &&
        latestSupervision.eventId !== prev.supervisionEventId &&
        latestSupervision.executed &&
        latestSupervision.action === 'MOVE_SL_BREAKEVEN' &&
        audio.orderFilledSound
      ) {
        playAudioCue('BREAK_EVEN', audio.masterVolume);
      }
    }

    prevAudioMarkersRef.current = {
      pendingCoPilotCount: pendingCount,
      cooldownUntilMs,
      supervisionEventId: latestSupervision?.eventId ?? null,
    };
  }, [snapshot]);

  // Global Cmd+K / Ctrl+K, '/', and Alt+1/2/3 workstation screen shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        if (e.key === '1') {
          e.preventDefault();
          setScreen('ai_intelligence');
          return;
        }
        if (e.key === '2') {
          e.preventDefault();
          setScreen('strategies');
          return;
        }
        if (e.key === '3') {
          e.preventDefault();
          setScreen('portfolio');
          return;
        }
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
          return;
        }
        e.preventDefault();
        setCommandPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const runAction = useCallback(
    async <T,>(fn: () => Promise<T>, successTitle?: string): Promise<T | null> => {
      try {
        const res = await fn();
        setIsOperatorAuthenticated(Boolean(getOperatorToken()));
        await refreshSnapshot();
        if (successTitle) {
          notify('SUCCESS', successTitle);
          const audio = audioAlertsRef.current;
          if (audio && !audio.muted && audio.orderFilledSound) {
            playAudioCue('INFO', audio.masterVolume);
          }
        }
        return res;
      } catch (err) {
        if (err instanceof ApiAuthError) {
          pendingRetryRef.current = { fn, successTitle };
          setAuthModalOpen(true);
          notify('WARNING', 'Operator unlock required', 'Authenticate to commit workstation changes.');
          return null;
        }
        notify('ERROR', 'Action failed', err instanceof Error ? err.message : String(err));
        return null;
      }
    },
    [notify, refreshSnapshot]
  );

  // Sync auth unlock events immediately
  useEffect(() => {
    const onUnlocked = () => {
      setIsOperatorAuthenticated(Boolean(getOperatorToken()));
      refreshSnapshot();
    };
    window.addEventListener('atheer-auth-unlocked', onUnlocked);
    return () => window.removeEventListener('atheer-auth-unlocked', onUnlocked);
  }, [refreshSnapshot]);

  // When auth succeeds, re-run pending mutation automatically
  useEffect(() => {
    if (isOperatorAuthenticated && pendingRetryRef.current) {
      const { fn, successTitle } = pendingRetryRef.current;
      pendingRetryRef.current = null;
      fn()
        .then(async () => {
          await refreshSnapshot();
          if (successTitle) {
            notify('SUCCESS', successTitle);
            const audio = audioAlertsRef.current;
            if (audio && !audio.muted && audio.orderFilledSound) {
              playAudioCue('INFO', audio.masterVolume);
            }
          }
        })
        .catch((err) => {
          notify('ERROR', 'Action failed', err instanceof Error ? err.message : String(err));
        });
    }
  }, [isOperatorAuthenticated, notify, refreshSnapshot]);

  const safeCopyText = useCallback(
    async (label: string, text: string) => {
      const lower = text.toLowerCase();
      if (
        snapshot?.preferences.clipboardExcludeSecrets &&
        (lower.includes('x-cap-api-key') ||
          lower.includes('x-security-token') ||
          lower.includes('cst:') ||
          lower.includes('password'))
      ) {
        notify('ERROR', 'Clipboard policy blocked copy', 'Sensitive credential material is excluded from clipboard.');
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        notify('INFO', `Copied ${label}`, 'Placed on clipboard safely.');
      } catch {
        notify('WARNING', 'Clipboard unavailable', 'Browser clipboard permission not granted.');
      }
    },
    [notify, snapshot?.preferences.clipboardExcludeSecrets]
  );

  const logoutOperator = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      setOperatorToken(null);
    }
    setIsOperatorAuthenticated(false);
    setSnapshot(null);
    setAuthModalOpen(true);
    notify('INFO', 'Operator session locked');
  }, [notify]);

  return (
    <TradingContext.Provider
      value={{
        snapshot,
        loading,
        wsConnected,
        screen,
        setScreen,
        selectedEpic,
        setSelectedEpic,
        selectedResolution,
        setSelectedResolution,
        theme,
        toggleTheme,
        zenMode,
        setZenMode,
        toggleZenMode,
        isOperatorAuthenticated,
        authModalOpen,
        setAuthModalOpen,
        commandPaletteOpen,
        setCommandPaletteOpen,
        toasts,
        notify,
        refreshSnapshot,
        runAction,
        safeCopyText,
        logoutOperator,
        firebaseUser,
        firebaseAuthReady,
        signInGoogle,
        signOutGoogle,
      }}
    >
      {children}
    </TradingContext.Provider>
  );
}

export function useTrading(): TradingContextValue {
  const ctx = useContext(TradingContext);
  if (!ctx) throw new Error('useTrading must be used inside TradingProvider');
  return ctx;
}
