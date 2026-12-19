# Learn2Step

Learn2Step is a responsive Chicago Stepping learning platform built with Angular 22, Ionic, Firebase Authentication, Cloud Firestore, and Firebase Storage.

## Requirements

- Node.js 20.19+ or 22.12+ and npm
- A Firebase project with Email/Password Authentication, Firestore, and Storage enabled
- Firebase CLI for deploying Firestore rules
- A Google Cloud service account for the one-time seed command

## Run locally

```sh
npm install
npm start
```

The Firebase web configuration for the L2S Video project is in `src/environments/environment.ts` and `src/environments/environment.prod.ts`. Do not place Admin SDK credentials in frontend code.

## Firebase setup and seed

1. Enable Email/Password in Firebase Authentication and create a Firestore database and Storage bucket.
2. Deploy access rules with `firebase deploy --only firestore:rules,storage`.
3. Authenticate the Firebase Admin SDK using Application Default Credentials (`gcloud auth application-default login`) or `GOOGLE_APPLICATION_CREDENTIALS` pointing to a service account file.
4. Create an initial admin account and populate instructors/video examples:

```sh
FIREBASE_PROJECT_ID=your-project-id \
LEARN2STEP_ADMIN_EMAIL=admin@example.com \
LEARN2STEP_ADMIN_PASSWORD='use-a-unique-strong-password' \
npm run seed
```

PowerShell equivalent:

```powershell
$env:FIREBASE_PROJECT_ID = 'your-project-id'
$env:LEARN2STEP_ADMIN_EMAIL = 'admin@example.com'
$env:LEARN2STEP_ADMIN_PASSWORD = 'use-a-unique-strong-password'
npm run seed
```

The script creates the admin account if it does not exist, marks its email verified, and sets the trusted Firebase custom claim `role: admin`. The account can then log in through `/login`. Seeded VIP content requires an administrator or a custom claim of `role: vip` (or legacy `isVip: true`) to read. Admins can manage profile VIP membership from the Admin page. Standard users cannot grant roles or VIP membership. Custom claims may take effect after signing out and back in to refresh the token.

To promote an **existing** Firebase Authentication account without creating a second account or reseeding content, authenticate the Admin SDK as above and run:

```powershell
$env:FIREBASE_PROJECT_ID = 'l2svideo'
$env:LEARN2STEP_ADMIN_EMAIL = 'antonioavalos4545@gmail.com'
npm run promote-admin
```

This preserves the account's other custom claims and sets `role: admin` and `isVip: true`. Admins already have VIP access; the explicit VIP claim also marks the membership clearly. The account owner must sign out and back in after promotion so Firebase refreshes the ID token. The command requires permission to update users in that Firebase project; Firebase Console access alone does not provide credentials to this local app.

## Content and contact

The initial video catalog includes General, Basics, Left Turn, Right Turn, Half Turn, and VIP examples. The public instructor page includes Moe and Charlie. The admin screen manages Firestore video and instructor records and can review user profiles. The contact form writes validated submissions to `contactMessages`; administrators can read those submissions in Firestore. Set the displayed contact address in `src/app/contact/contact.page.ts` to the mailbox your team monitors. The sample welcome video URL is illustrative and should be replaced with an owned, approved Learn2Step video before launch. Radio uses the existing SoundCloud integration; set its playlist URL in `src/environments/environment.ts`.

## Production notes

- Deploy `firestore.rules` and `storage.rules` with the Firebase CLI before launch. VIP videos and all admin writes are guarded by Firestore rules and custom claims in addition to client-side route guards.
- The Firebase web config is public by design; use Firebase Authentication and Security Rules to protect data. Keep Admin SDK service credentials secret.
- Configure Firebase Auth authorized domains, email verification templates, monitoring, backups, and an owned welcome video / radio playlist for the deployment environment.
- `npm run build` creates the production bundle in `www/`.

## Completion checklist

- [x] Home / opening page with welcome video embed, Learn2Step introduction, and navigation to app sections.
- [x] Videos categories for General Chicago Stepping, Basics, Left Turn, Right Turn, and Half Turn, plus VIP content gated to VIP/admin roles.
- [x] Instructors page with Moe and Charlie bios and visual placeholders.
- [x] Radio page in primary navigation, using the existing SoundCloud player integration.
- [x] Contact page with required-field, email, length validation, success/error states, Firestore delivery, and displayed contact email.
- [x] Authenticated Profile page with editable display name/location and read-only email.
- [x] Admin page guarded by role and server-enforced rules; supports video/instructor create/delete and user profile review.
- [x] Email/password authentication, signup/login flows, standard/VIP/admin authorization model, and signup defaults to standard user.
- [x] Responsive primary navigation links Home, Videos, Instructors, Radio, Contact, Profile (when signed in), and Admin (admin only).
- [x] Seed command supplies Moe, Charlie, sample videos in every category, and an administrator account.
- [x] Responsive layout for the new content pages and mobile navigation.
- [x] Setup/run instructions and final checklist are documented here.

## Video page uploads and playback

Video page metadata lives in `videos/{videoId}` in Cloud Firestore. Each record has a stable Firestore document ID and fields such as `title`, `category`, `instructor`, `duration`, `image`, `isGuestPreview`, `storagePath`, `contentType`, `sizeBytes`, `createdAt`, and `updatedAt`. The video file is stored independently at `videos/public/{videoId}/{fileName}` or `videos/vip/{videoId}/{fileName}`. Replacing or removing one page operates only on that page's Storage object and Firestore record.

The Admin page supports creating a video page with an MP4, WebM, or QuickTime file, replacing its file, editing its title/instructor/duration/thumbnail, and removing the page and file. Files are limited to 500 MB. Upload progress is shown; the same MIME type and size constraints are enforced by Storage rules. VIP Storage reads require an admin/VIP custom claim or `profiles/{uid}.isVip == true`. Storage rules read the profile document, so Firebase may ask you to enable Cloud Storage's access to Cloud Firestore when deploying these rules.

Before using uploads in the deployed app:

1. In Firebase Console, make sure Cloud Storage is enabled for project `l2svideo` and its bucket matches `storageBucket` in both environment files.
2. Deploy the updated rules from Command Prompt in the project directory:

```cmd
firebase deploy --project l2svideo --only firestore:rules,storage
```

3. If the CLI prompts to allow Storage rules to read Firestore profile documents, approve that connection. Do not replace either rules file with permissive test rules.
4. Existing seeded video documents need the `duration`, `image`, and `isGuestPreview` fields. Run the seed command with the project and Admin SDK credentials from the Firebase setup section to update the sample records. Existing uploaded `storagePath` values are preserved by the seed command.
5. Sign in with an administrator account, open `/admin`, select a category, and upload a video file. VIP videos are available from `/vip` to VIP members and administrators.

Cloud Storage download URLs returned by Firebase are bearer URLs: anyone who obtains a URL may be able to reuse it. The Storage rules protect obtaining a URL through the app, but strict anti-sharing or expiring playback links require a trusted server endpoint that issues short-lived URLs.
- [x] Firestore-backed video page metadata is loaded into the Videos and VIP pages and can be edited by administrators.
- [x] Admin-only video upload, replacement, and removal use a separate Cloud Storage folder for each video page.
- [x] Uploaded videos play in the app; upload progress, MP4/WebM/QuickTime and 500 MB validation, and user-facing operation/playback errors are implemented.
- [x] Firestore and Storage rules enforce admin writes, VIP reads, and server-side video type/size limits.
