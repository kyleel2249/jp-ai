import AsyncStorage from "@react-native-async-storage/async-storage";
import { getApp, getApps, initializeApp } from "@firebase/app";
import {
  createUserWithEmailAndPassword, getAuth, getReactNativePersistence, initializeAuth,
  onAuthStateChanged as firebaseOnAuthStateChanged, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut, type User,
} from "@firebase/auth";

const config = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || "jopearl-ai",
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};
const configured = Boolean(config.apiKey && config.projectId && config.appId);
let auth: ReturnType<typeof getAuth> | null = null;
if (configured) {
  const app = getApps().length ? getApp() : initializeApp(config);
  try { auth = initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) }); }
  catch { auth = getAuth(app); }
}
export type SessionUser = User;
export const firebaseConfigured = configured;
export function onAuthStateChanged(callback: (user: SessionUser | null) => void) {
  if (!auth) { callback(null); return () => undefined; }
  return firebaseOnAuthStateChanged(auth, callback);
}
function requireAuth() {
  if (!auth) throw new Error("Firebase is not configured in this build. Add the Firebase Android configuration secret and rebuild.");
  return auth;
}
export async function signIn(email: string, password: string) {
  return signInWithEmailAndPassword(requireAuth(), email, password);
}
export async function signUp(email: string, password: string) {
  return createUserWithEmailAndPassword(requireAuth(), email, password);
}
export async function resetPassword(email: string) {
  return sendPasswordResetEmail(requireAuth(), email);
}
export async function logOut() {
  return signOut(requireAuth());
}
