import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const projectId = process.env.FIREBASE_PROJECT_ID || 'l2svideo';
const email = process.env.LEARN2STEP_ADMIN_EMAIL;
if (!email) throw new Error('Set LEARN2STEP_ADMIN_EMAIL to the existing Firebase Authentication account email.');

initializeApp({ credential: applicationDefault(), projectId });
const auth = getAuth();
const user = await auth.getUserByEmail(email.trim());
await auth.setCustomUserClaims(user.uid, {
  ...user.customClaims,
  role: 'admin',
  isVip: true,
});
console.log(`Granted administrator and VIP access to ${user.email} (${user.uid}) in Firebase project ${projectId}. Sign out and back in to refresh the ID token.`);
