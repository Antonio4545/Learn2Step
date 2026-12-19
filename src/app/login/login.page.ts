import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/angular';
import { AccountService } from '../auth/account.service';

@Component({
  selector: 'app-login',
  templateUrl: './login.page.html',
  styleUrl: './login.page.scss',
  imports: [CommonModule, IonContent, IonHeader, IonTitle, IonToolbar, ReactiveFormsModule, RouterLink],
})
export class LoginPage {
  readonly form = this.formBuilder.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });
  isSubmitting = false;
  errorMessage = '';
  successMessage = '';
  verificationRequired = false;

  constructor(
    private readonly formBuilder: FormBuilder,
    private readonly accounts: AccountService,
    private readonly router: Router,
  ) {}

  async submit(): Promise<void> {
    this.errorMessage = '';
    this.successMessage = '';
    this.verificationRequired = false;
    if (this.form.invalid || this.isSubmitting) {
      this.form.markAllAsTouched();
      return;
    }

    this.isSubmitting = true;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const { email, password } = this.form.getRawValue();
      const loginFlow = (async () => {
        await this.accounts.signIn({ email: email ?? '', password: password ?? '' });
        await this.router.navigateByUrl('/profile');
      })();
      const deadline = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error('Sign-in did not finish. Check that Email/Password sign-in is enabled in Firebase Authentication and that your connection is working.')),
          12_000,
        );
      });
      await Promise.race([loginFlow, deadline]);
    } catch (error) {
      this.errorMessage = error instanceof Error ? error.message : 'We could not log you in. Please try again.';
      this.verificationRequired = this.errorMessage.toLowerCase().includes('confirm your email');
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      this.isSubmitting = false;
    }
  }

  async resendVerification(): Promise<void> {
    this.errorMessage = '';
    this.successMessage = '';
    const { email, password } = this.form.getRawValue();
    if (!email || !password) {
      this.errorMessage = 'Enter your email and password first.';
      return;
    }
    this.isSubmitting = true;
    try {
      await this.accounts.resendVerification(email, password);
      this.successMessage = 'A new confirmation email has been sent. Check your inbox and spam folder.';
      this.verificationRequired = false;
    } catch (error) {
      this.errorMessage = error instanceof Error ? error.message : 'We could not resend the confirmation email.';
    } finally {
      this.isSubmitting = false;
    }
  }

  submitFromEnter(event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      event.preventDefault();
      void this.submit();
    }
  }
}
