import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import {
  doc,
  getDoc,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore/lite';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Explicitly bind to the provisioned Firestore Enterprise database ID.
// Use Firestore Lite (HTTPS REST fetch) since the app performs one-shot reads/writes
// without onSnapshot listeners; this avoids browser WebChannel/Fetch-stream timeouts.
function initDb(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        ignoreUndefinedProperties: true,
      },
      firebaseConfig.firestoreDatabaseId,
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = initDb();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  const probe = async () => {
    await getDoc(doc(db, 'publicBoards', 'connection_probe'));
  };
  try {
    await probe();
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    // Permission denied confirms the Firestore backend is online and enforcing rules.
    if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
      return;
    }
    if (msg.includes('the client is offline') || msg.includes('unavailable') || msg.includes('failed to fetch')) {
      // Allow one brief retry for cold-start database wake-up before logging
      try {
        await new Promise((resolve) => window.setTimeout(resolve, 1500));
        await probe();
      } catch (retryError) {
        const retryMsg = retryError instanceof Error ? retryError.message.toLowerCase() : String(retryError).toLowerCase();
        if (retryMsg.includes('the client is offline') || retryMsg.includes('unavailable') || retryMsg.includes('failed to fetch')) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
  }
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  return signOut(auth);
}

export function getFriendlyErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (!error) return fallback;
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes('popup-closed-by-user')) return 'Sign-in window was closed before completing.';
  if (raw.includes('popup-blocked')) return 'Your browser blocked the sign-in popup. Please allow popups for this site.';
  if (raw.includes('the client is offline') || raw.includes('Failed to fetch') || raw.includes('network-request-failed')) {
    return 'Could not reach the database right now. Please check your internet connection and try again.';
  }
  if (raw.includes('Quota exceeded')) return 'Daily database quota exceeded. Quota resets at midnight Pacific time.';
  if (raw.includes('Missing or insufficient permissions') || raw.includes('permission-denied')) {
    return 'You do not have permission to perform this action.';
  }
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed.error) return getFriendlyErrorMessage(new Error(parsed.error), fallback);
  } catch {
    // Plain error message
  }
  return raw.length > 180 ? fallback : raw;
}

testConnection();
