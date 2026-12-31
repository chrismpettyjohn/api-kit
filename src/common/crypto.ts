import {createHash, timingSafeEqual} from 'node:crypto';

const enc = new TextEncoder();

/** AES-GCM encryption for secrets at rest. Blob format: `<iv b64>.<ciphertext b64>`. */
export class SecretBox {
  private keyPromise: Promise<CryptoKey> | undefined;

  constructor(private readonly secret: string) {
    if (secret.length < 15) throw new Error('Encryption key must be at least 15 characters');
  }

  async encrypt(plain: string): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await this.key(), enc.encode(plain));
    return `${Buffer.from(iv).toString('base64')}.${Buffer.from(ct).toString('base64')}`;
  }

  async decrypt(blob: string): Promise<string> {
    const [iv, ct] = blob.split('.');
    const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: Buffer.from(iv!, 'base64')}, await this.key(), Buffer.from(ct!, 'base64'));
    return new TextDecoder().decode(pt);
  }

  private key() {
    this.keyPromise ??= (async () => {
      const hash = await crypto.subtle.digest('SHA-256', enc.encode(this.secret));
      return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
    })();
    return this.keyPromise;
  }
}

/** Free-function form, for drop-in replacement of an app's `encryptSecret`/`decryptSecret`. */
export function createSecretBox(secret: string) {
  const box = new SecretBox(secret);
  return {encryptSecret: (plain: string) => box.encrypt(plain), decryptSecret: (blob: string) => box.decrypt(blob)};
}

export function randomToken(bytes = 24): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('base64url');
}

/** Compares two secrets (API keys, signatures) without leaking how much matched through timing. */
export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');
