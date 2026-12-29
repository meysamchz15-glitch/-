import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { YouTubeChannelInfo } from '../shared/types';

export const YOUTUBE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube',
];

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;

// Strictly in-memory token cache (never stored in localStorage/sessionStorage)
let inMemoryAccessToken: string | null = null;

function getFirebaseAuth(): Auth {
  if (!appInstance) {
    appInstance = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  }
  if (!authInstance) {
    authInstance = getAuth(appInstance);
  }
  return authInstance;
}

export function getInMemoryYouTubeToken(): string | null {
  return inMemoryAccessToken;
}

export function clearInMemoryYouTubeToken(): void {
  inMemoryAccessToken = null;
}

export function subscribeYouTubeAuthUser(
  callback: (user: User | null) => void
): () => void {
  const auth = getFirebaseAuth();
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      inMemoryAccessToken = null;
    }
    callback(user);
  });
}

export async function connectYouTubeWithGoogle(
  forceConsent = false,
  forceSelectAccount = true
): Promise<{
  user: User;
  accessToken: string;
  channel: YouTubeChannelInfo;
}> {
  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  for (const scope of YOUTUBE_OAUTH_SCOPES) {
    provider.addScope(scope);
  }
  const promptParts: string[] = [];
  if (forceSelectAccount) promptParts.push('select_account');
  if (forceConsent) promptParts.push('consent');
  provider.setCustomParameters({
    include_granted_scopes: 'true',
    ...(promptParts.length > 0 ? { prompt: promptParts.join(' ') } : {}),
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;

  if (!accessToken) {
    throw new Error('توکن دسترسی یوتیوب از گوگل دریافت نشد. لطفاً مجدداً مجوز را تایید کنید.');
  }

  inMemoryAccessToken = accessToken;

  const chRes = await fetch('/api/youtube/channel', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const chData = (await chRes.json().catch(() => ({}))) as {
    channel?: YouTubeChannelInfo;
    error?: string;
  };
  if (!chRes.ok || !chData.channel) {
    throw new Error(
      chData.error || 'دریافت اطلاعات کانال یوتیوب ناموفق بود.'
    );
  }

  return {
    user: result.user,
    accessToken,
    channel: chData.channel,
  };
}

export async function fetchActiveChannelIfTokenExists(): Promise<YouTubeChannelInfo | null> {
  if (!inMemoryAccessToken) return null;
  const res = await fetch('/api/youtube/channel', {
    headers: {
      Authorization: `Bearer ${inMemoryAccessToken}`,
    },
  });
  if (res.status === 401 || res.status === 403) {
    inMemoryAccessToken = null;
    return null;
  }
  if (!res.ok) return null;
  const data = (await res.json()) as { channel?: YouTubeChannelInfo };
  return data.channel ?? null;
}

export async function disconnectYouTubeAccount(): Promise<void> {
  inMemoryAccessToken = null;
  const auth = getFirebaseAuth();
  await signOut(auth);
}

export async function switchYouTubeAccount(): Promise<{
  user: User;
  accessToken: string;
  channel: YouTubeChannelInfo;
}> {
  await disconnectYouTubeAccount();
  return connectYouTubeWithGoogle(true, true);
}

