import admin from 'firebase-admin';
import { initFirestore } from '../services/firestore.js';

/**
 * 以 firebase-admin 驗證登入頁送回的 Firebase ID Token（含撤銷檢查）。
 * 使用與 Firestore 相同的 Service Account，不需要額外金鑰。
 */
function ensureAdminApp() {
  if (!admin.apps.length) initFirestore();
  return admin.auth();
}

export async function verifyFirebaseIdToken(idToken) {
  const decoded = await ensureAdminApp().verifyIdToken(idToken, true);
  return {
    uid: decoded.uid,
    email: decoded.email,
    signInProvider: decoded.firebase?.sign_in_provider
  };
}

export async function isFirebaseUserActive(uid) {
  try {
    const user = await ensureAdminApp().getUser(uid);
    return !user.disabled;
  } catch {
    return false;
  }
}

export function parseFirebaseWebConfig(raw) {
  if (!raw || !String(raw).trim()) return null;
  try {
    const parsed = JSON.parse(String(raw).trim());
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}
