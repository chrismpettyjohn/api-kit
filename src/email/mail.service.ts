import {errorMessage} from '../contracts/error.js';
import {Inject, Injectable, Logger} from '@nestjs/common';
import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';

const RESEND_URL = 'https://api.resend.com/emails';

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** Sends email through Resend. Without `RESEND_API_KEY` it logs the email instead, for local dev. */
@Injectable()
export class MailService {
  private readonly log = new Logger('Mail');

  constructor(@Inject(API_KIT_OPTIONS) private opts: ApiKitOptions) {}

  /** `"Name" <address>`, with the name quoted so commas and other specials survive. */
  private from(): string {
    const name = (this.opts.email.name ?? this.opts.appName).replace(/["\\\r\n]/g, '');
    return `"${name}" <${this.opts.email.address}>`;
  }

  get enabled(): boolean {
    return !!this.opts.email.resendApiKey;
  }

  async send(email: Email): Promise<void> {
    const key = this.opts.email.resendApiKey;
    if (!key) {
      this.log.warn(`RESEND_API_KEY unset; not sending "${email.subject}" to ${email.to}:\n${email.text}`);
      return;
    }
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({from: this.from(), ...email, to: [email.to]}),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text().catch(errorMessage)}`);
  }

  /** The "set or reset your password" email. */
  passwordEmail(to: string, link: string): Email {
    const app = this.opts.appName;
    const text = [
      `Someone asked to set or reset the password for your ${app} account.`,
      '',
      `Choose a new password here (the link works for 1 hour, once):`,
      link,
      '',
      `If this wasn't you, ignore this email. Your password won't change.`,
    ].join('\n');
    const a = escapeHtml(app);
    const l = escapeHtml(link);
    const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;line-height:1.5;color:#1d1d1f;max-width:480px">
<p>Someone asked to set or reset the password for your ${a} account.</p>
<p><a href="${l}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#0a84ff;color:#fff;text-decoration:none;font-weight:600">Choose a new password</a></p>
<p style="color:#6e6e73;font-size:13px">The link works for 1 hour, once. If this wasn't you, ignore this email. Your password won't change.</p>
</div>`;
    return {to, subject: `Set your ${app} password`, text, html};
  }
}
