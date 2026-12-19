import { CommonModule } from '@angular/common';
import { Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonFooter, IonHeader, IonIcon, IonToolbar } from '@ionic/angular';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { getDownloadURL, ref } from 'firebase/storage';
import { FirebaseError } from 'firebase/app';
import { addIcons } from 'ionicons';
import { chevronBack, homeOutline, personOutline, playCircleOutline, radioOutline, ribbonOutline, search } from 'ionicons/icons';
import { firebaseDb, firebaseStorage } from '../firebase';
import { Learn2StepLogoComponent } from '../shared/learn2step-logo.component';
import { VideoItem } from '../videos/video-list-item.component';

const DEFAULT_THUMBNAIL = 'https://images.unsplash.com/photo-1504609813442-a8924e83f76e?auto=format&fit=crop&w=480&q=80';

@Component({
  selector: 'app-vip',
  templateUrl: './vip.page.html',
  styleUrls: ['./vip.page.scss'],
  imports: [CommonModule, IonContent, IonFooter, IonHeader, IonIcon, IonToolbar, Learn2StepLogoComponent, RouterLink],
})
export class VipPage {
  readonly filters = ['All'];
  readonly lessons = signal<VideoItem[]>([]);
  readonly error = signal('');
  readonly loading = signal(true);
  readonly playingLesson = signal<VideoItem | null>(null);
  readonly playingUrl = signal<string | null>(null);
  readonly playbackError = signal('');
  activeFilter = 'All';

  constructor() {
    addIcons({ chevronBack, homeOutline, personOutline, playCircleOutline, radioOutline, ribbonOutline, search });
    void this.loadLessons();
  }

  get filteredLessons(): VideoItem[] {
    return this.activeFilter === 'All' ? this.lessons() : this.lessons().filter((lesson) => lesson.category === this.activeFilter);
  }

  onFilterTap(filter: string): void { this.activeFilter = filter; }
  onSearchTap(): void { /* Search is available on the Videos page. */ }

  async playLesson(lesson: VideoItem): Promise<void> {
    this.playbackError.set('');
    this.playingLesson.set(lesson);
    this.playingUrl.set(null);
    try {
      if (!lesson.storagePath) throw new Error('This VIP lesson does not have a video file yet. Ask an administrator to upload it.');
      this.playingUrl.set(await getDownloadURL(ref(firebaseStorage, lesson.storagePath)));
    } catch (error) {
      if (error instanceof FirebaseError && error.code === 'storage/unauthorized') this.playbackError.set('Your account does not have permission to play this VIP video.');
      else if (error instanceof FirebaseError && error.code === 'storage/object-not-found') this.playbackError.set('This video file is missing. Ask an administrator to replace it.');
      else this.playbackError.set(error instanceof Error ? error.message : 'The VIP video could not be loaded. Check your connection and try again.');
    }
  }

  closePlayer(): void { this.playingLesson.set(null); this.playingUrl.set(null); this.playbackError.set(''); }
  onPlaybackError(): void { this.playbackError.set('Playback stopped because this video could not be loaded. Check your connection or ask an administrator to replace it.'); }

  private async loadLessons(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const snapshot = await getDocs(query(collection(firebaseDb, 'videos'), where('category', '==', 'VIP')));
      this.lessons.set(snapshot.docs.map((item) => {
        const data = item.data();
        return {
          id: item.id,
          title: typeof data['title'] === 'string' ? data['title'] : 'Untitled lesson',
          instructor: `with ${typeof data['instructor'] === 'string' ? data['instructor'] : 'Learn2Step'}`,
          category: 'VIP',
          duration: typeof data['duration'] === 'string' ? data['duration'] : '',
          image: typeof data['image'] === 'string' && data['image'] ? data['image'] : DEFAULT_THUMBNAIL,
          storagePath: typeof data['storagePath'] === 'string' ? data['storagePath'] : '',
        };
      }));
    } catch (error) {
      this.error.set(error instanceof FirebaseError && error.code === 'permission-denied'
        ? 'VIP lessons are restricted to VIP members and administrators. Confirm your account access and Firestore rules.'
        : 'VIP lessons could not be loaded. Check your connection and Firebase rules.');
    } finally { this.loading.set(false); }
  }
}



