import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const projectId = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID;
const adminEmail = process.env.LEARN2STEP_ADMIN_EMAIL;
const adminPassword = process.env.LEARN2STEP_ADMIN_PASSWORD;
if (!projectId || !adminEmail || !adminPassword) throw new Error('Set FIREBASE_PROJECT_ID, LEARN2STEP_ADMIN_EMAIL, and LEARN2STEP_ADMIN_PASSWORD.');
initializeApp({ credential: applicationDefault(), projectId });
const auth = getAuth();
const db = getFirestore();
let admin;
try { admin = await auth.getUserByEmail(adminEmail); }
catch { admin = await auth.createUser({ email: adminEmail, password: adminPassword, displayName: 'Learn2Step Admin', emailVerified: true }); }
await auth.setCustomUserClaims(admin.uid, { ...admin.customClaims, role: 'admin', isVip: true });
await db.collection('profiles').doc(admin.uid).set({ username: 'Learn2Step Admin', usernameLower: 'learn2step-admin', email: adminEmail, location: 'Chicago, IL', avatarUrl: null, isVip: true, createdAt: FieldValue.serverTimestamp() }, { merge: true });

const videos = [
  ['welcome', 'Chicago Stepping: Welcome & Overview', 'General', 'Moe', '04:20', true],
  ['basics', 'Stepping Basics: Timing and Foundation', 'Basics', 'Moe', '08:32', false],
  ['left-turn', 'The Left Turn, Step by Step', 'Left Turn', 'Charlie', '06:45', false],
  ['right-turn', 'Smooth Right Turn', 'Right Turn', 'Moe', '07:10', false],
  ['half-turn', 'Half Turn and Return', 'Half Turn', 'Charlie', '05:54', false],
  ['vip-foundations', 'VIP: Foundation and Partner Connection', 'VIP', 'Moe & Charlie', '10:24', false],
];
const thumbnails = [
  'https://images.unsplash.com/photo-1504609813442-a8924e83f76e?auto=format&fit=crop&w=640&q=80',
  'https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?auto=format&fit=crop&w=640&q=80',
  'https://images.unsplash.com/photo-1524368535928-5b5e00ddc76b?auto=format&fit=crop&w=640&q=80',
  'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?auto=format&fit=crop&w=640&q=80',
  'https://images.unsplash.com/photo-1504609813442-a8924e83f76e?auto=format&fit=crop&w=640&q=80',
  'https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?auto=format&fit=crop&w=640&q=80',
];
for (let index = 0; index < videos.length; index++) {
  const [id, title, category, instructor, duration, isGuestPreview] = videos[index];
  await db.collection('videos').doc(id).set({ title, category, instructor, duration, image: thumbnails[index], isGuestPreview, updatedAt: FieldValue.serverTimestamp(), createdAt: FieldValue.serverTimestamp() }, { merge: true });
}
for (const [id, name, bio] of [
  ['moe', 'Moe', 'Moe brings years of Chicago Stepping experience to approachable lessons focused on timing, confidence, and fundamentals.'],
  ['charlie', 'Charlie', 'Charlie makes partner connection feel natural and breaks turns and transitions into clear, repeatable steps.'],
]) await db.collection('instructors').doc(id).set({ name, bio }, { merge: true });
console.log(`Seeded Learn2Step in ${projectId}. Admin: ${adminEmail}`);
