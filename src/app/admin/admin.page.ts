import { CommonModule } from '@angular/common';
import { Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { deleteObject, ref, uploadBytesResumable, type UploadTask } from 'firebase/storage';
import { firebaseDb, firebaseStorage } from '../firebase';

const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const VIDEO_CATEGORIES = ['General', 'Basics', 'Left Turn', 'Right Turn', 'Half Turn', 'VIP'];

interface VideoRecord {
  id: string;
  title: string;
  instructor: string;
  category: string;
  duration: string;
  image: string;
  isGuestPreview: boolean;
  storagePath?: string;
  contentType?: string;
  sizeBytes?: number;
  createdAt?: unknown;
}

interface ProfileRecord { id: string; username?: string; email?: string; isVip?: boolean; }
interface InstructorRecord { id: string; name: string; bio: string; }

@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin.page.html',
  styleUrl: './admin.page.scss',
})
export class AdminPage {
  readonly videos = signal<VideoRecord[]>([]);
  readonly instructors = signal<InstructorRecord[]>([]);
  readonly users = signal<ProfileRecord[]>([]);
  readonly error = signal('');
  readonly notice = signal('');
  readonly loading = signal(true);
  readonly uploading = signal<Record<string, number>>({});
  readonly busy = signal<Set<string>>(new Set());
  readonly addingVideoId = signal('');
  readonly categories = VIDEO_CATEGORIES;

  title = '';
  instructor = '';
  category = 'General';
  duration = '';
  image = '';
  newVideoFile: File | null = null;
  readonly replacementFiles = signal<Record<string, File>>({});

  constructor() { void this.load(); }

  async load(): Promise<void> {
    this.error.set('');
    this.loading.set(true);
    try {
      const [videoSnapshot, instructorSnapshot, profileSnapshot] = await Promise.all([
        getDocs(collection(firebaseDb, 'videos')),
        getDocs(collection(firebaseDb, 'instructors')),
        getDocs(collection(firebaseDb, 'profiles')),
      ]);
      this.videos.set(videoSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as VideoRecord));
      this.instructors.set(instructorSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as InstructorRecord));
      this.users.set(profileSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as ProfileRecord));
    } catch {
      this.error.set('Admin data could not be loaded. Confirm the account has the admin claim and deploy the Firestore rules.');
    } finally {
      this.loading.set(false);
    }
  }

  selectNewVideo(event: Event): void {
    this.newVideoFile = this.fileFromEvent(event);
  }

  selectReplacement(videoId: string, event: Event): void {
    const file = this.fileFromEvent(event);
    this.replacementFiles.update((files) => {
      const updated = { ...files };
      if (file) updated[videoId] = file;
      else delete updated[videoId];
      return updated;
    });
  }

  async addVideo(): Promise<void> {
    this.error.set('');
    this.notice.set('');
    const file = this.newVideoFile;
    const validation = this.validateVideo(file);
    if (validation) { this.error.set(validation); return; }
    const title = this.title.trim();
    const instructor = this.instructor.trim();
    if (!title || !instructor) { this.error.set('Enter a video title and instructor.'); return; }

    const videoRef = doc(collection(firebaseDb, 'videos'));
    this.addingVideoId.set(videoRef.id);
    this.setBusy(videoRef.id, true);
    try {
      await setDoc(videoRef, {
        title,
        instructor,
        category: this.category,
        duration: this.duration.trim(),
        image: this.image.trim(),
        isGuestPreview: this.category === 'General' && this.videos().every((video) => !video.isGuestPreview),
        storagePath: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      let uploadedPath = '';
      try {
        uploadedPath = await this.uploadForVideo(videoRef.id, this.category, file!);
        await updateDoc(videoRef, { storagePath: uploadedPath, contentType: file!.type, sizeBytes: file!.size, updatedAt: serverTimestamp() });
      } catch (error) {
        if (uploadedPath) await deleteObject(ref(firebaseStorage, uploadedPath)).catch(() => undefined);
        await deleteDoc(videoRef).catch(() => undefined);
        throw error;
      }
      this.title = '';
      this.instructor = '';
      this.duration = '';
      this.image = '';
      this.newVideoFile = null;
      await this.load();
      this.notice.set('Video page created and uploaded.');
    } catch (error) {
      this.error.set(this.errorMessage(error, 'Video could not be created.'));
    } finally {
      this.setBusy(videoRef.id, false);
      this.addingVideoId.set('');
      this.uploading.update((items) => { const next = { ...items }; delete next[videoRef.id]; return next; });
    }
  }

  async replaceVideo(video: VideoRecord): Promise<void> {
    this.error.set('');
    this.notice.set('');
    const file = this.replacementFiles()[video.id];
    const validation = this.validateVideo(file);
    if (validation) { this.error.set(validation); return; }
    this.setBusy(video.id, true);
    try {
      const newPath = await this.uploadForVideo(video.id, video.category, file!);
      try {
        await updateDoc(doc(firebaseDb, 'videos', video.id), {
          storagePath: newPath,
          contentType: file!.type,
          sizeBytes: file!.size,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        await deleteObject(ref(firebaseStorage, newPath)).catch(() => undefined);
        throw error;
      }
      if (video.storagePath && video.storagePath !== newPath) {
        try { await deleteObject(ref(firebaseStorage, video.storagePath)); }
        catch { this.notice.set('The new video is active, but the previous file could not be removed. Remove the orphaned file from Firebase Storage.'); }
      }
      this.replacementFiles.update((files) => { const next = { ...files }; delete next[video.id]; return next; });
      await this.load();
      if (!this.notice()) this.notice.set('Video replaced successfully.');
    } catch (error) {
      this.error.set(this.errorMessage(error, 'Video replacement failed. The previous video is still in place.'));
    } finally {
      this.setBusy(video.id, false);
      this.uploading.update((items) => { const next = { ...items }; delete next[video.id]; return next; });
    }
  }

  async saveMetadata(video: VideoRecord): Promise<void> {
    this.error.set('');
    try {
      await updateDoc(doc(firebaseDb, 'videos', video.id), {
        title: video.title.trim(),
        instructor: video.instructor.trim(),
        duration: video.duration.trim(),
        image: video.image.trim(),
        updatedAt: serverTimestamp(),
      });
      this.notice.set('Video page details saved.');
      await this.load();
    } catch (error) {
      this.error.set(this.errorMessage(error, 'Video page details could not be saved.'));
    }
  }

  async removeVideo(video: VideoRecord): Promise<void> {
    this.error.set('');
    this.notice.set('');
    if (!window.confirm(`Remove “${video.title}” and its uploaded video file?`)) return;
    this.setBusy(video.id, true);
    try {
      if (video.storagePath) {
        try { await deleteObject(ref(firebaseStorage, video.storagePath)); }
        catch (error) {
          if (!(error && typeof error === 'object' && 'code' in error && error.code === 'storage/object-not-found')) throw error;
        }
      }
      await deleteDoc(doc(firebaseDb, 'videos', video.id));
      await this.load();
      this.notice.set('Video page and its file were removed.');
    } catch (error) {
      this.error.set(this.errorMessage(error, 'Video could not be removed. The page record was kept.'));
    } finally {
      this.setBusy(video.id, false);
    }
  }

  async addInstructor(): Promise<void> {
    const name = this.newInstructorName.trim();
    const bio = this.newInstructorBio.trim();
    if (!name || !bio) { this.error.set('Enter an instructor name and bio.'); return; }
    try {
      await setDoc(doc(collection(firebaseDb, 'instructors')), { name, bio, createdAt: serverTimestamp() });
      this.newInstructorName = '';
      this.newInstructorBio = '';
      await this.load();
    } catch { this.error.set('Instructor could not be added.'); }
  }

  newInstructorName = '';
  newInstructorBio = '';

  async removeInstructor(instructor: InstructorRecord): Promise<void> {
    if (!window.confirm(`Remove instructor “${instructor.name}”?`)) return;
    try { await deleteDoc(doc(firebaseDb, 'instructors', instructor.id)); await this.load(); }
    catch { this.error.set('Instructor could not be removed.'); }
  }

  async toggleVip(user: ProfileRecord): Promise<void> {
    try {
      await updateDoc(doc(firebaseDb, 'profiles', user.id), { isVip: !user.isVip });
      await this.load();
    } catch { this.error.set('Membership could not be updated.'); }
  }

  private fileFromEvent(event: Event): File | null {
    return (event.target as HTMLInputElement).files?.[0] ?? null;
  }

  private validateVideo(file: File | null | undefined): string | null {
    if (!file) return 'Choose a video file first.';
    if (!ALLOWED_VIDEO_TYPES.has(file.type)) return 'Choose an MP4, WebM, or QuickTime video.';
    if (file.size <= 0 || file.size > MAX_VIDEO_BYTES) return 'Video files must be larger than 0 bytes and no larger than 500 MB.';
    return null;
  }

  private async uploadForVideo(videoId: string, category: string, file: File): Promise<string> {
    const visibility = category === 'VIP' ? 'vip' : 'public';
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100) || 'lesson-video';
    const path = `videos/${visibility}/${videoId}/${Date.now()}-${safeName}`;
    const task: UploadTask = uploadBytesResumable(ref(firebaseStorage, path), file, { contentType: file.type, customMetadata: { videoId } });
    await new Promise<void>((resolve, reject) => {
      task.on('state_changed', (snapshot) => {
        const percent = snapshot.totalBytes ? Math.round(snapshot.bytesTransferred / snapshot.totalBytes * 100) : 0;
        this.uploading.update((items) => ({ ...items, [videoId]: percent }));
      }, reject, resolve);
    });
    return path;
  }

  private setBusy(id: string, value: boolean): void {
    this.busy.update((items) => {
      const next = new Set(items);
      if (value) next.add(id); else next.delete(id);
      return next;
    });
  }

  private errorMessage(error: unknown, fallback: string): string {
    if (error && typeof error === 'object' && 'code' in error) {
      const code = String(error.code);
      if (code === 'storage/unauthorized' || code === 'permission-denied') return 'Firebase denied this change. Confirm this account has the admin role and deploy the current rules.';
      if (code === 'storage/bucket-not-found') return 'The Firebase Storage bucket was not found. Enable Storage and confirm the configured bucket.';
      if (code === 'storage/canceled') return 'The upload was canceled. The previous video remains available.';
      if (code === 'storage/retry-limit-exceeded' || code === 'unavailable') return 'The connection interrupted this change. Check your connection and try again.';
    }
    if (error instanceof Error && error.message) return error.message;
    return fallback;
  }
}



