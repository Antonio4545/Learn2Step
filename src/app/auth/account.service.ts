import { Injectable, signal } from '@angular/core';
import { FirebaseError } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User,
  type UserCredential,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { environment } from '../../environments/environment';
import { firebaseAuth, firebaseDb, firebaseStorage } from '../firebase';

export interface CreateAccountInput {
  email: string;
  password: string;
  username: string;
}

export interface CreateAccountResult {
  emailConfirmationRequired: boolean;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface AccountProfile {
  username: string;
  email: string;
  location: string | null;
  avatarUrl: string | null;
  isVip: boolean;
  role: 'user' | 'vip' | 'admin';
  memberSince: string;
  profileLoadWarning: boolean;
}

@Injectable({ providedIn: 'root' })
export class AccountService {
  readonly isLoggedIn = signal(false);
  readonly currentUsername = signal<string | null>(null);
  readonly currentRole = signal<'user' | 'vip' | 'admin'>('user');
  readonly loginUrl = environment.loginUrl;

  constructor() {
    onAuthStateChanged(firebaseAuth, (user) => this.updateSession(user));
  }

  get isConfigured(): boolean {
    return Boolean(environment.firebase.apiKey && environment.firebase.projectId);
  }

  async isUsernameAvailable(username: string): Promise<boolean> {
    const normalized = this.normalizeUsername(username);
    if (!normalized) return false;

    try {
      const usernameDoc = await getDoc(doc(firebaseDb, 'usernames', normalized));
      return !usernameDoc.exists();
    } catch {
      throw new Error('We could not check that username. Please try again.');
    }
  }

  async createAccount(input: CreateAccountInput): Promise<CreateAccountResult> {
    let user: User;
    try {
      const credential = await createUserWithEmailAndPassword(firebaseAuth, input.email.trim(), input.password);
      user = credential.user;
    } catch (error) {
      throw this.accountCreationError(error);
    }

    const username = input.username.trim();
    const usernameLower = this.normalizeUsername(username);
    let profileCreated = false;

    try {
      const usernameRef = doc(firebaseDb, 'usernames', usernameLower);
      const profileRef = doc(firebaseDb, 'profiles', user.uid);

      await runTransaction(firebaseDb, async (transaction) => {
        const existingUsername = await transaction.get(usernameRef);
        if (existingUsername.exists()) throw new Error('That username is already taken. Please choose another.');

        transaction.set(usernameRef, { uid: user.uid });
        transaction.set(profileRef, {
          username,
          usernameLower,
          email: user.email ?? input.email.trim(),
          location: null,
          avatarUrl: null,
          isVip: false,
          createdAt: serverTimestamp(),
        });
      });
      profileCreated = true;

      await updateProfile(user, { displayName: username });
      await sendEmailVerification(user);
      await signOut(firebaseAuth);
      return { emailConfirmationRequired: true };
    } catch (error) {
      if (profileCreated) {
        try {
          await runTransaction(firebaseDb, async (transaction) => {
            const usernameRef = doc(firebaseDb, 'usernames', usernameLower);
            const usernameDoc = await transaction.get(usernameRef);
            if (usernameDoc.data()?.['uid'] === user.uid) transaction.delete(usernameRef);
            transaction.delete(doc(firebaseDb, 'profiles', user.uid));
          });
        } catch {
          // Best effort cleanup if profile setup failed after the account was created.
        }
      }
      if (firebaseAuth.currentUser?.uid === user.uid) {
        try { await deleteUser(user); } catch { /* Keep the original error for the user. */ }
      }
      throw this.accountCreationError(error);
    }
  }

  async signIn(input: LoginInput): Promise<void> {
    let user: User;
    try {
      const request = signInWithEmailAndPassword(firebaseAuth, input.email.trim(), input.password);
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const timeoutError = new Error('Firebase did not respond within 20 seconds. Check your internet connection and try again.');
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(timeoutError), 20_000);
      });
      let credential: UserCredential;
      try {
        credential = await Promise.race([request, timeout]);
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
      }
      user = credential.user;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Firebase did not respond')) throw error;
      if (error instanceof FirebaseError) {
        if (error.code === 'auth/operation-not-allowed') {
          throw new Error('Email and password sign-in is not enabled in Firebase Authentication.');
        }
        if (error.code === 'auth/network-request-failed') {
          throw new Error('Could not reach Firebase. Check your internet connection and try again.');
        }
        if (error.code === 'auth/unauthorized-domain') {
          throw new Error('This site is not authorized for Firebase sign-in. Add its hostname under Firebase Authentication → Settings → Authorized domains.');
        }
        if (error.code === 'auth/requests-to-this-api-are-blocked') {
          throw new Error('Firebase blocked the sign-in request. Check the API key restrictions in Google Cloud Console.');
        }
        if (error.code === 'auth/invalid-api-key' || error.code === 'auth/invalid-project-id') {
          throw new Error('The Firebase app configuration is invalid. Check the Firebase project settings.');
        }
        if (['auth/invalid-credential', 'auth/user-not-found', 'auth/wrong-password'].includes(error.code)) {
          throw new Error('These details do not match an account in the L2S Video Firebase project. Check your email and password. An account created in a different Firebase project will need to be created again here.');
        }
      }
      throw new Error('We could not log you in with those details. Check your email and password, then try again.');
    }

    // Email verification is encouraged, but must not block a valid Firebase login.
    // Auth state listeners run asynchronously; update our route-facing session before returning.
    this.updateSession(user);
  }

  async resendVerification(email: string, password: string): Promise<void> {
    const credential = await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
    if (credential.user.emailVerified) {
      void signOut(firebaseAuth).catch(() => undefined);
      throw new Error('This email is already confirmed. Try logging in again.');
    }
    await sendEmailVerification(credential.user);
    void signOut(firebaseAuth).catch(() => undefined);
  }

  async signOut(): Promise<void> {
    await signOut(firebaseAuth);
  }

  async getCurrentProfile(): Promise<AccountProfile> {
    const user = firebaseAuth.currentUser;
    if (!user) throw new Error('Log in to view your profile information.');

    let profile: Record<string, unknown> = {};
    let profileLoadWarning = false;
    try {
      const profileDoc = await this.withTimeout(
        getDoc(doc(firebaseDb, 'profiles', user.uid)),
        'Your profile is taking too long to load. Check your connection and try again.',
      );
      profile = profileDoc.data() ?? {};
    } catch {
      // Authentication can still work when Firestore has not been created/configured yet.
      profileLoadWarning = true;
    }
    const username = this.stringValue(profile['username']) ?? user.displayName ?? user.email?.split('@')[0] ?? 'Member';
    const createdAt = profile['createdAt'];
    const memberSinceDate = createdAt instanceof Timestamp
      ? createdAt.toDate()
      : user.metadata.creationTime
        ? new Date(user.metadata.creationTime)
        : null;
    let claims: Awaited<ReturnType<User['getIdTokenResult']>> | null = null;
    try {
      claims = await this.withTimeout(
        user.getIdTokenResult(),
        'Your account is signed in, but Firebase is taking too long to finish loading.',
      );
    } catch {
      profileLoadWarning = true;
    }
    const role = claims?.claims['role'] === 'admin' ? 'admin' : (profile['isVip'] === true || claims?.claims['role'] === 'vip' || claims?.claims['isVip'] === true || claims?.claims['is_vip'] === true) ? 'vip' : 'user';

    return {
      username,
      email: user.email ?? '',
      location: this.stringValue(profile['location']),
      avatarUrl: this.stringValue(profile['avatarUrl']) ?? user.photoURL,
      isVip: role === 'vip' || role === 'admin',
      role,
      profileLoadWarning,
      memberSince: memberSinceDate
        ? new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(memberSinceDate)
        : 'Unknown',
    };
  }

  async getRole(): Promise<'user' | 'vip' | 'admin'> {
    const user = firebaseAuth.currentUser;
    if (!user) return 'user';
    const token = await this.withTimeout(
      user.getIdTokenResult(),
      'We could not verify your account role. Check your connection and try again.',
    );
    if (token.claims['role'] === 'admin') return 'admin';
    if (token.claims['role'] === 'vip' || token.claims['isVip'] === true || token.claims['is_vip'] === true) return 'vip';
    const profile = await this.withTimeout(
      getDoc(doc(firebaseDb, 'profiles', user.uid)),
      'We could not verify your account role. Check your connection and try again.',
    );
    return profile.data()?.['isVip'] === true ? 'vip' : 'user';
  }

  async updateProfileDetails(username: string, location: string): Promise<void> {
    const user = firebaseAuth.currentUser;
    if (!user) throw new Error('Log in to edit your profile.');
    const cleanName = username.trim();
    if (cleanName.length < 2 || cleanName.length > 40) throw new Error('Name must be between 2 and 40 characters.');
    const profileRef = doc(firebaseDb, 'profiles', user.uid);
    const profile = await getDoc(profileRef);
    const oldUsername = this.normalizeUsername(this.stringValue(profile.data()?.['username']) ?? '');
    const newUsername = this.normalizeUsername(cleanName);
    if (oldUsername !== newUsername) {
      const oldUsernameRef = doc(firebaseDb, 'usernames', oldUsername);
      const newUsernameRef = doc(firebaseDb, 'usernames', newUsername);
      await runTransaction(firebaseDb, async (transaction) => {
        const existing = await transaction.get(newUsernameRef);
        if (existing.exists() && existing.data()['uid'] !== user.uid) throw new Error('That username is already in use.');
        transaction.delete(oldUsernameRef);
        transaction.set(newUsernameRef, { uid: user.uid });
        transaction.update(profileRef, { username: cleanName, usernameLower: newUsername, location: location.trim() || null });
      });
    } else {
      await runTransaction(firebaseDb, async (transaction) => { transaction.update(profileRef, { username: cleanName, location: location.trim() || null }); });
    }
    await updateProfile(user, { displayName: cleanName });
    this.currentUsername.set(cleanName);
  }

  async saveProfilePhoto(file: File): Promise<string> {
    const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    if (!allowedTypes.has(file.type)) throw new Error('Choose a JPG, PNG, WEBP, or GIF image.');
    if (file.size > 5 * 1024 * 1024) throw new Error('Profile photos must be 5 MB or smaller.');

    const user = firebaseAuth.currentUser;
    if (!user) throw new Error('Log in before saving a profile photo.');

    try {
      const extension = file.name.split('.').pop()?.replace(/[^a-z0-9]/gi, '') || 'image';
      const photoRef = ref(firebaseStorage, `avatars/${user.uid}/avatar-${Date.now()}.${extension}`);
      const uploaded = await uploadBytes(photoRef, file, { contentType: file.type });
      const avatarUrl = await getDownloadURL(uploaded.ref);
      await updateProfile(user, { photoURL: avatarUrl });
      await updateDoc(doc(firebaseDb, 'profiles', user.uid), { avatarUrl });
      return avatarUrl;
    } catch (error) {
      if (error instanceof FirebaseError && error.code === 'storage/unauthorized') {
        throw new Error('Firebase is blocking this upload. Check the Storage rules for the avatars folder.');
      }
      if (error instanceof FirebaseError && error.code === 'storage/bucket-not-found') {
        throw new Error('The Firebase Storage bucket was not found. Check that Storage is enabled for this project.');
      }
      throw new Error('We could not save your photo. Please try again.');
    }
  }

  private normalizeUsername(username: string): string {
    return username.trim().toLowerCase();
  }

  private stringValue(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  private async withTimeout<T>(request: Promise<T>, message: string, milliseconds = 12_000): Promise<T> {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        request,
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error(message)), milliseconds);
        }),
      ]);
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
  }

  private accountCreationError(error: unknown): Error {
    if (error instanceof Error && error.message.startsWith('That username is already taken.')) return error;
    if (error instanceof FirebaseError) {
      if (error.code === 'auth/email-already-in-use') return new Error('An account with that email already exists. Try logging in.');
      if (error.code === 'auth/invalid-email') return new Error('Enter a valid email address.');
      if (error.code === 'auth/weak-password') return new Error('Choose a stronger password and try again.');
      if (error.code === 'auth/operation-not-allowed') return new Error('Email and password sign-in is not enabled in Firebase Authentication.');
      if (error.code === 'permission-denied' || error.code === 'firestore/permission-denied') {
        return new Error('Firebase is blocking account setup. Check the Firestore rules for usernames and profiles.');
      }
    }
    return new Error('We could not create your account right now. Please try again.');
  }

  private updateSession(user: User | null): void {
    this.isLoggedIn.set(Boolean(user));
    this.currentUsername.set(user?.displayName ?? null);
    this.currentRole.set('user');
    if (user) void this.getRole().then((role) => this.currentRole.set(role)).catch(() => this.currentRole.set('user'));
  }
}
