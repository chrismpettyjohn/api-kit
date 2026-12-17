#!/usr/bin/env node
// Makes a VAPID key pair for Web Push: an ECDSA P-256 key, in the base64url form browsers and web-push expect.
//   api-kit-vapid               print VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY lines
//   api-kit-vapid --write .env  add them to an env file (refuses to replace existing keys without --force)
import {generateKeyPairSync} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';

const args = process.argv.slice(2);
const writeAt = args.indexOf('--write');
const file = writeAt >= 0 ? args[writeAt + 1] : undefined;
const force = args.includes('--force');
if (writeAt >= 0 && !file) {
  console.error('Usage: api-kit-vapid [--write <env file>] [--force]');
  process.exit(1);
}

const {publicKey, privateKey} = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
const pub = publicKey.export({format: 'jwk'});
const priv = privateKey.export({format: 'jwk'});
const b64 = buf => buf.toString('base64url');
const point = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')]);
const keys = {VAPID_PUBLIC_KEY: b64(point), VAPID_PRIVATE_KEY: priv.d};

if (!file) {
  for (const [k, v] of Object.entries(keys)) console.log(`${k}=${v}`);
  process.exit(0);
}

let text = existsSync(file) ? readFileSync(file, 'utf8') : '';
const has = k => new RegExp(`^${k}=\\S`, 'm').test(text);
if (!force && Object.keys(keys).some(has)) {
  console.error(`${file} already has VAPID keys. New keys cut off every device that turned on notifications;`);
  console.error('each would have to turn them on again. Rerun with --force to replace them anyway.');
  process.exit(1);
}
for (const [k, v] of Object.entries(keys)) {
  const line = new RegExp(`^${k}=.*$`, 'm');
  text = line.test(text) ? text.replace(line, `${k}=${v}`) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${k}=${v}\n`;
}
writeFileSync(file, text);
console.log(`Wrote VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to ${file}. Restart the API to use them.`);
