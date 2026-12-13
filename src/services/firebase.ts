import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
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
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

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
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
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

export interface LeaderboardRecord {
  uid: string;
  displayName: string;
  avatarColor: string;
  bestScore: number;
  maxLevel: number;
  maxCombo: number;
  gamesPlayed: number;
}

function sanitizeDisplayName(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'Игрок';
  return cleaned.slice(0, 32);
}

function sanitizeHexColor(raw: string | null | undefined): string {
  if (raw && /^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  return '#38bdf8';
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function fetchGlobalLeaderboard(maxRows = 25): Promise<LeaderboardRecord[]> {
  const path = 'leaderboard';
  try {
    const q = query(
      collection(db, path),
      where('bestScore', '>=', 0),
      orderBy('bestScore', 'desc'),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: String(data.uid ?? d.id),
        displayName: String(data.displayName ?? 'Игрок'),
        avatarColor: sanitizeHexColor(data.avatarColor),
        bestScore: Number(data.bestScore ?? 0),
        maxLevel: Number(data.maxLevel ?? 1),
        maxCombo: Number(data.maxCombo ?? 0),
        gamesPlayed: Number(data.gamesPlayed ?? 1),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchUserStats(uid: string): Promise<{
  bestScore: number;
  maxLevel: number;
  multiplayerWins: number;
  avatarColor: string;
  displayName: string;
} | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      bestScore: Number(d.bestScore ?? 0),
      maxLevel: Number(d.maxLevel ?? 1),
      multiplayerWins: Number(d.multiplayerWins ?? 0),
      avatarColor: sanitizeHexColor(d.avatarColor),
      displayName: sanitizeDisplayName(d.displayName),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveRunToFirestore(params: {
  user: User;
  displayName: string;
  avatarColor: string;
  score: number;
  level: number;
  maxCombo: number;
  wonMultiplayer?: boolean;
}): Promise<void> {
  const { user, score, level, maxCombo, wonMultiplayer } = params;
  if (!user.emailVerified) return;

  const cleanUid = user.uid;
  const cleanName = sanitizeDisplayName(params.displayName || user.displayName);
  const cleanColor = sanitizeHexColor(params.avatarColor);
  const clampedScore = Math.max(0, Math.min(100000000, Math.floor(score)));
  const clampedLevel = Math.max(1, Math.min(100000, Math.floor(level)));
  const clampedCombo = Math.max(0, Math.min(100000, Math.floor(maxCombo)));

  // 1. Update private user profile
  const userPath = `users/${cleanUid}`;
  try {
    const userRef = doc(db, 'users', cleanUid);
    const existingUserSnap = await getDoc(userRef);

    if (!existingUserSnap.exists()) {
      const payload: Record<string, unknown> = {
        uid: cleanUid,
        displayName: cleanName,
        avatarColor: cleanColor,
        bestScore: clampedScore,
        maxLevel: clampedLevel,
        multiplayerWins: wonMultiplayer ? 1 : 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (user.email) {
        payload.email = user.email.slice(0, 128);
      }
      await setDoc(userRef, payload);
    } else {
      const prev = existingUserSnap.data();
      const payload: Record<string, unknown> = {
        uid: cleanUid,
        displayName: cleanName,
        avatarColor: cleanColor,
        bestScore: Math.max(Number(prev.bestScore ?? 0), clampedScore),
        maxLevel: Math.max(Number(prev.maxLevel ?? 1), clampedLevel),
        multiplayerWins: Number(prev.multiplayerWins ?? 0) + (wonMultiplayer ? 1 : 0),
        createdAt: prev.createdAt,
        updatedAt: serverTimestamp(),
      };
      if (user.email) {
        payload.email = user.email.slice(0, 128);
      }
      await setDoc(userRef, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  // 2. Update public leaderboard entry
  const lbPath = `leaderboard/${cleanUid}`;
  try {
    const lbRef = doc(db, 'leaderboard', cleanUid);
    const existingLbSnap = await getDoc(lbRef);

    if (!existingLbSnap.exists()) {
      await setDoc(lbRef, {
        uid: cleanUid,
        displayName: cleanName,
        avatarColor: cleanColor,
        bestScore: clampedScore,
        maxLevel: clampedLevel,
        maxCombo: clampedCombo,
        gamesPlayed: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prev = existingLbSnap.data();
      await setDoc(lbRef, {
        uid: cleanUid,
        displayName: cleanName,
        avatarColor: cleanColor,
        bestScore: Math.max(Number(prev.bestScore ?? 0), clampedScore),
        maxLevel: Math.max(Number(prev.maxLevel ?? 1), clampedLevel),
        maxCombo: Math.max(Number(prev.maxCombo ?? 0), clampedCombo),
        gamesPlayed: Number(prev.gamesPlayed ?? 0) + 1,
        createdAt: prev.createdAt,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, lbPath);
  }
}
