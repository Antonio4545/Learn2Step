import { CommonModule } from '@angular/common';
import { Component, ElementRef, OnDestroy, inject, signal, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ActionSheetController, AlertController, IonContent, IonFooter, IonHeader, IonIcon, IonToolbar } from '@ionic/angular';
import { onAuthStateChanged, type Unsubscribe } from 'firebase/auth';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { getDownloadURL, ref } from 'firebase/storage';
import { FirebaseError } from 'firebase/app';
import { addIcons } from 'ionicons';
import { chevronBack, home, personOutline, playCircle, radioOutline, ribbonOutline, search } from 'ionicons/icons';
import { AccountService } from '../auth/account.service';
import { firebaseAuth, firebaseDb, firebaseStorage } from '../firebase';
import { FilterChipComponent } from './filter-chip.component';
import { VideoItem, VideoListItemComponent } from './video-list-item.component';

const DEFAULT_THUMBNAIL = 'https://images.unsplash.com/photo-1504609813442-a8924e83f76e?auto=format&fit=crop&w=640&q=80';

@Component({
  selector: 'app-videos',
  templateUrl: './videos.page.html',
  styleUrl: './videos.page.scss',
  imports: [CommonModule, FilterChipComponent, FormsModule, IonContent, IonFooter, IonHeader, IonIcon, IonToolbar, RouterLink, VideoListItemComponent],
})
export class VideosPage implements OnDestroy {
  readonly account = inject(AccountService);
  @ViewChild('documentSearch') private documentSearch?: ElementRef<HTMLInputElement>;
  readonly filters = ['General', 'Basics', 'Left Turn', 'Right Turn', 'Half Turn'];
  readonly videoRecords = signal<VideoItem[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal('');
  readonly playbackError = signal('');
  readonly playingVideo = signal<VideoItem | null>(null);
  readonly playingUrl = signal<string | null>(null);
  activeFilter = 'General';
  searchTerm = '';
  private authUnsubscribe?: Unsubscribe;
  private loadVersion = 0;

  constructor(
    private readonly actions: ActionSheetController,
    private readonly alerts: AlertController,
    private readonly router: Router,
  ) {
    addIcons({ chevronBack, home, personOutline, playCircle, radioOutline, ribbonOutline, search });
    this.authUnsubscribe = onAuthStateChanged(firebaseAuth, (user) => { void this.loadVideos(Boolean(user)); });
  }

  ngOnDestroy(): void { this.authUnsubscribe?.(); }

  get filteredVideos(): VideoItem[] {
    const queryText = this.searchTerm.trim().toLocaleLowerCase();
    return this.videoRecords().filter((video) => video.category === this.activeFilter
      && (!queryText || `${video.title} ${video.instructor}`.toLocaleLowerCase().includes(queryText)));
  }

  setFilter(filter: string): void { this.activeFilter = filter; }
  focusSearch(): void { this.documentSearch?.nativeElement.focus(); }

  async openVideo(video: VideoItem): Promise<void> {
    if (!this.account.isLoggedIn() && !video.isGuestPreview) {
      await this.router.navigateByUrl('/login');
      return;
    }
    this.playbackError.set('');
    this.playingVideo.set(video);
    this.playingUrl.set(null);
    try {
      if (!video.storagePath) throw new Error('This lesson does not have a video file yet. Ask an administrator to upload it.');
      this.playingUrl.set(await getDownloadURL(ref(firebaseStorage, video.storagePath)));
    } catch (error) {
      this.playbackError.set(this.videoError(error, 'This video could not be loaded. Check your connection and try again.'));
    }
  }

  closePlayer(): void {
    this.playingVideo.set(null);
    this.playingUrl.set(null);
    this.playbackError.set('');
  }

  onPlaybackError(): void {
    this.playbackError.set('Playback stopped because the video could not be loaded. Check your connection or ask an administrator to replace the file.');
  }

  async openMenu(video: VideoItem): Promise<void> {
    const sheet = await this.actions.create({ header: video.title, buttons: [
      { text: 'Share', handler: () => this.showActionMessage('Video sharing is not configured yet.') },
      { text: 'Save', handler: () => this.showActionMessage('Saved videos are not configured yet.') },
      { text: 'Report', role: 'destructive', handler: () => this.showActionMessage('Contact hello@learn2step.com to report a video.') },
      { text: 'Cancel', role: 'cancel' },
    ] });
    await sheet.present();
  }

  private async loadVideos(signedIn: boolean): Promise<void> {
    const version = ++this.loadVersion;
    this.loading.set(true);
    this.loadError.set('');
    try {
      const videosRef = collection(firebaseDb, 'videos');
      const videosQuery = signedIn
        ? query(videosRef, where('category', 'in', this.filters))
        : query(videosRef, where('category', '==', 'General'), where('isGuestPreview', '==', true));
      const snapshot = await getDocs(videosQuery);
      if (version !== this.loadVersion) return;
      const records = snapshot.docs.map((item) => {
        const data = item.data();
        return {
          id: item.id,
          title: this.stringField(data['title'], 'Untitled lesson'),
          instructor: `with ${this.stringField(data['instructor'], 'Learn2Step')}`,
          category: this.stringField(data['category'], 'General'),
          duration: this.stringField(data['duration'], ''),
          image: typeof data['image'] === 'string' && data['image'] ? data['image'] : DEFAULT_THUMBNAIL,
          isGuestPreview: data['isGuestPreview'] === true,
          storagePath: typeof data['storagePath'] === 'string' ? data['storagePath'] : '',
          url: typeof data['url'] === 'string' ? data['url'] : '',
        } satisfies VideoItem;
      });
      this.videoRecords.set(records);
    } catch (error) {
      if (version !== this.loadVersion) return;
      this.loadError.set(this.videoError(error, 'Videos could not be loaded. Check your connection and Firebase rules.'));
      this.videoRecords.set([]);
    } finally {
      if (version === this.loadVersion) this.loading.set(false);
    }
  }

  private stringField(value: unknown, fallback: string): string { return typeof value === 'string' ? value : fallback; }

  private videoError(error: unknown, fallback: string): string {
    if (error instanceof FirebaseError && error.code === 'storage/unauthorized') return 'Your account is not authorized to play this video.';
    if (error instanceof FirebaseError && error.code === 'storage/object-not-found') return 'This video file is missing. Ask an administrator to replace it.';
    if (error instanceof FirebaseError && error.code === 'storage/bucket-not-found') return 'The Firebase Storage bucket is unavailable. Ask an administrator to check Firebase Storage setup.';
    if (error instanceof FirebaseError && error.code === 'permission-denied') return 'Firebase rules denied access to these videos. Ask an administrator to check your membership and deployed rules.';
    if (error instanceof Error && error.message) return error.message;
    return fallback;
  }

  private async showActionMessage(message: string): Promise<void> {
    const alert = await this.alerts.create({ message, buttons: ['OK'] });
    await alert.present();
  }
}

