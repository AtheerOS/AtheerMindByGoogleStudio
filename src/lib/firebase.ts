import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  BacktestResult,
  BrokerEnvironment,
  CandleResolution,
  GlJournalBatch,
  TradeDossier,
  WorkspaceLayout,
} from '../types/trading.ts';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export function subscribeToFirebaseAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGooglePopup(): Promise<User> {
  const credential = await signInWithPopup(auth, googleProvider);
  return credential.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
function sanitizeDocId(raw: string, maxLen = 64): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, maxLen);
  return VALID_ID_RE.test(clean) ? clean : `id_${Date.now()}`;
}

export interface CloudUserPreferences {
  theme: 'dark' | 'light';
  defaultEnvironment: BrokerEnvironment;
  defaultEpic: string;
  defaultResolution: CandleResolution;
  compactDensity: boolean;
  audioMuted: boolean;
  masterVolume: number;
}

export async function loadCloudPreferences(userId: string): Promise<CloudUserPreferences | null> {
  const path = `users/${userId}/preferences/default`;
  try {
    const snap = await getDoc(doc(db, 'users', userId, 'preferences', 'default'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      theme: data.theme === 'light' ? 'light' : 'dark',
      defaultEnvironment:
        data.defaultEnvironment === 'PAPER' || data.defaultEnvironment === 'LIVE'
          ? data.defaultEnvironment
          : 'DEMO',
      defaultEpic: typeof data.defaultEpic === 'string' ? data.defaultEpic : 'GOLD',
      defaultResolution: (data.defaultResolution as CandleResolution) || 'MINUTE_15',
      compactDensity: Boolean(data.compactDensity),
      audioMuted: Boolean(data.audioMuted),
      masterVolume: Number.isFinite(Number(data.masterVolume)) ? Number(data.masterVolume) : 65,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCloudPreferences(
  userId: string,
  prefs: CloudUserPreferences
): Promise<void> {
  const path = `users/${userId}/preferences/default`;
  const ref = doc(db, 'users', userId, 'preferences', 'default');
  const clamped = {
    theme: prefs.theme === 'light' ? 'light' : 'dark',
    defaultEnvironment:
      prefs.defaultEnvironment === 'PAPER' || prefs.defaultEnvironment === 'LIVE'
        ? prefs.defaultEnvironment
        : 'DEMO',
    defaultEpic: (prefs.defaultEpic?.trim() || 'GOLD').slice(0, 64),
    defaultResolution: prefs.defaultResolution,
    compactDensity: Boolean(prefs.compactDensity),
    audioMuted: Boolean(prefs.audioMuted),
    masterVolume: Math.min(100, Math.max(0, Number(prefs.masterVolume) || 0)),
  };
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: userId,
        ...clamped,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...clamped,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface CloudTradeJournalNote {
  noteId: string;
  epic: string;
  environment: BrokerEnvironment;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  title: string;
  body: string;
}

export async function listCloudJournalNotes(userId: string): Promise<CloudTradeJournalNote[]> {
  const path = `users/${userId}/journal`;
  try {
    const q = query(
      collection(db, 'users', userId, 'journal'),
      where('ownerId', '==', userId),
      orderBy('updatedAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        noteId: String(data.noteId ?? d.id),
        epic: String(data.epic ?? 'GOLD'),
        environment: (data.environment as BrokerEnvironment) || 'DEMO',
        sentiment: (data.sentiment as CloudTradeJournalNote['sentiment']) || 'NEUTRAL',
        title: String(data.title ?? ''),
        body: String(data.body ?? ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCloudJournalNote(
  userId: string,
  note: CloudTradeJournalNote
): Promise<void> {
  const noteId = sanitizeDocId(note.noteId || `note_${Date.now()}`);
  const path = `users/${userId}/journal/${noteId}`;
  const ref = doc(db, 'users', userId, 'journal', noteId);
  const fields = {
    epic: (note.epic || 'GOLD').slice(0, 64),
    environment: note.environment,
    sentiment: note.sentiment,
    title: (note.title || 'Untitled Note').slice(0, 120),
    body: (note.body || '-').slice(0, 2000),
  };
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: userId,
        noteId,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudJournalNote(userId: string, noteId: string): Promise<void> {
  const cleanId = sanitizeDocId(noteId);
  const path = `users/${userId}/journal/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'journal', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCloudWorkspaceLayout(
  userId: string,
  layout: WorkspaceLayout,
  activeEnvironment: BrokerEnvironment
): Promise<void> {
  const layoutId = sanitizeDocId(layout.layoutId);
  const path = `users/${userId}/workspaces/${layoutId}`;
  const ref = doc(db, 'users', userId, 'workspaces', layoutId);
  const widgetIds = layout.widgets
    .map((w) => sanitizeDocId(w.widgetId, 64))
    .slice(0, 16);
  const fields = {
    name: (layout.name || 'Workspace').slice(0, 80),
    description: (layout.description || '').slice(0, 240),
    widgetIds: widgetIds.length > 0 ? widgetIds : ['default_chart'],
    activeEnvironment,
  };
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: userId,
        layoutId,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCloudBacktestSummary(
  userId: string,
  result: BacktestResult
): Promise<void> {
  const runId = sanitizeDocId(result.backtestId);
  const path = `users/${userId}/backtests/${runId}`;
  const ref = doc(db, 'users', userId, 'backtests', runId);
  const metrics = {
    totalReturnPct: Math.max(-100, Math.min(100000, Number(result.netReturnPct) || 0)),
    sharpeRatio: Math.max(-50, Math.min(50, Number(result.sharpeRatio) || 0)),
    maxDrawdownPct: Math.max(0, Math.min(100, Number(result.maxDrawdownPct) || 0)),
    winRatePct: Math.max(0, Math.min(100, Number(result.winRatePct) || 0)),
    totalTrades: Math.max(0, Math.min(1000000, Math.round(Number(result.totalTrades) || 0))),
  };
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: userId,
        runId,
        strategyId: result.strategyId.slice(0, 64),
        epic: result.brokerEpic.slice(0, 64),
        resolution: result.resolution,
        ...metrics,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...metrics,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCloudGlBatchSummary(
  userId: string,
  batch: GlJournalBatch
): Promise<void> {
  const batchId = sanitizeDocId(batch.batchId);
  const path = `users/${userId}/glBatches/${batchId}`;
  const ref = doc(db, 'users', userId, 'glBatches', batchId);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: userId,
        batchId,
        environment: batch.environment,
        eventType: batch.eventType.slice(0, 48),
        totalDebitScaled: Math.max(0, Math.round(batch.totalDebitScaled)),
        totalCreditScaled: Math.max(0, Math.round(batch.totalCreditScaled)),
        isBalanced: Boolean(batch.isBalanced),
        note: (batch.note || '').slice(0, 320),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCloudTradeDossier(
  userId: string,
  dossier: TradeDossier
): Promise<void> {
  const dossierId = sanitizeDocId(dossier.dossierId);
  const path = `users/${userId}/dossiers/${dossierId}`;
  const ref = doc(db, 'users', userId, 'dossiers', dossierId);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: userId,
        dossierId,
        environment: dossier.environment,
        brokerEpic: dossier.brokerEpic.slice(0, 64),
        direction: dossier.direction,
        skillId: dossier.skillId.slice(0, 64),
        status: dossier.status,
        realizedPips: Number(dossier.realizedPips) || 0,
        maxFavorablePips: Number(dossier.maxFavorablePips) || 0,
        maxAdversePips: Number(dossier.maxAdversePips) || 0,
        entryRationale: (dossier.entryRationale || 'Execution record').slice(0, 1000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        status: dossier.status,
        realizedPips: Number(dossier.realizedPips) || 0,
        maxFavorablePips: Number(dossier.maxFavorablePips) || 0,
        maxAdversePips: Number(dossier.maxAdversePips) || 0,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
