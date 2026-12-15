import { safeStorage } from 'electron';
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/*
 * Secrets at rest (API keys, connector headers). On macOS Electron's safeStorage asks for the keychain password again
 * after every update of an app without an Apple team id (the keychain pins it to that exact build). So the app keeps
 * one random master key in the login keychain through Apple's own /usr/bin/security tool, which the keychain already
 * trusts, and encrypts with it (AES-256-GCM). Elsewhere it uses safeStorage as before.
 */
const MAGIC = Buffer.from('CW1');
const SERVICE = 'Clickwhisper Keys';
let master: Buffer | null = null;

function masterKey(): Buffer {
  if (master) return master;
  const sec = (args: string[]) => execFileSync('/usr/bin/security', args, { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let hex = '';
  try { hex = sec(['find-generic-password', '-s', SERVICE, '-a', 'master', '-w']); } catch { /* not there yet */ }
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    hex = randomBytes(32).toString('hex');
    // shortcut: the key is on security's command line for a moment (visible to this user's own processes); upgrade if that matters.
    sec(['add-generic-password', '-U', '-s', SERVICE, '-a', 'master', '-w', hex]);
  }
  return (master = Buffer.from(hex, 'hex'));
}

const mac = process.platform === 'darwin';
export const secretsAvailable = () => mac || safeStorage.isEncryptionAvailable();

export function encrypt(text: string): Buffer {
  if (!mac) return safeStorage.encryptString(text);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', masterKey(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}

/** legacy: the file was written by safeStorage (before 0.4.2) and should be written again with encrypt(). */
export function decrypt(buf: Buffer): { text: string; legacy: boolean } {
  if (!mac || !buf.subarray(0, 3).equals(MAGIC)) return { text: safeStorage.decryptString(buf), legacy: mac };
  const d = createDecipheriv('aes-256-gcm', masterKey(), buf.subarray(3, 15));
  d.setAuthTag(buf.subarray(15, 31));
  return { text: Buffer.concat([d.update(buf.subarray(31)), d.final()]).toString('utf8'), legacy: false };
}
