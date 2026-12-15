// Copyright 2026 Clickwhisper contributors
// SPDX-License-Identifier: Apache-2.0
// The rules for tasks that come from the bridge over native messaging (native-channel.ts), as pure functions so they
// are unit tested: which sites need the user's approval, what a protected step is called in the protocol, what a write
// card is called, the cost of a run, the limits, and which configured Anthropic model a task means.
import { isUrlAllowed } from '@src/browser-control';
import type { UserStepDetails } from '@src/browser-control';
import type { ModelRef, Usage } from '@src/store/types';
import { ANTHROPIC_PRICES, FALLBACK_PRICE } from './anthropic-prices';

export interface Limits {
  maxMinutes: number;
  maxUsd: number;
  maxSteps: number;
}

/** Used for a limit the task leaves out or gives as something other than a positive number. */
// No limit unless the bridge sends one (the owner set it in config.json).
export const DEFAULT_LIMITS: Limits = { maxMinutes: Infinity, maxUsd: Infinity, maxSteps: Infinity };

export function limitsOf(given: unknown): Limits {
  const g = (given ?? {}) as Partial<Record<keyof Limits, unknown>>;
  const pick = (key: keyof Limits) => {
    const v = g[key];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : DEFAULT_LIMITS[key];
  };
  return { maxMinutes: pick('maxMinutes'), maxUsd: pick('maxUsd'), maxSteps: pick('maxSteps') };
}

/** The first limit a task went over, as a sentence for the result, or null. */
export function limitExceeded(used: { elapsedMs: number; usd: number; steps: number }, limits: Limits): string | null {
  if (used.elapsedMs > limits.maxMinutes * 60_000) return `Time limit reached (${limits.maxMinutes} min).`;
  if (used.usd > limits.maxUsd) return `Cost limit reached ($${used.usd.toFixed(3)} > $${limits.maxUsd}).`;
  if (used.steps > limits.maxSteps) return `Step limit reached (${limits.maxSteps} steps).`;
  return null;
}

/**
 * A host no real address has: with an empty allowlist the session's navigation policy still has a list, so the layer
 * blocks every site at the network instead of allowing every site.
 */
const NOTHING = 'nothing.invalid';

/** The allow list for the layer's navigation policy (a host allows its subdomains too). */
export function allowPolicy(allowlist: readonly string[]): string[] {
  const clean = allowlist.map(h => h.trim().toLowerCase()).filter(Boolean);
  return clean.length ? clean : [NOTHING];
}

/** Whether loading the address needs the user's approval first (kind "site"). */
export function needsSiteApproval(url: string, allowlist: readonly string[]): boolean {
  return !isUrlAllowed(url, allowPolicy(allowlist), []);
}

/** The host an approval adds to the task's allowlist, or null for an address without one. */
export function hostOf(url: string): string | null {
  try {
    const host = new URL(url.trim()).hostname.toLowerCase().replace(/\.$/, '');
    return host || null;
  } catch {
    return null;
  }
}

export type ForbiddenKind = 'payment' | 'password' | '2fa' | 'permission_grant';

/** The protocol's name for a step the layer left to the user, or null for one that is not forbidden (a page prompt). */
export function forbiddenKind(details: Pick<UserStepDetails, 'reason' | 'target'>): ForbiddenKind | null {
  if (details.reason === 'pay') return 'payment';
  if (details.reason === 'grant') return 'permission_grant';
  if (details.reason !== 'secret') return null;
  // A secret field is a password, a card number or security code, or a one-time code; the target names the field.
  const target = details.target ?? '';
  if (/card|cvc|cvv|security code|expir|karte|κάρτ|καρτ/i.test(target)) return 'payment';
  if (/one[- ]time|otp|2fa|two[- ]factor|verification|totp|sms|code|κωδικός μίας|επαλήθευσ/i.test(target)) return '2fa';
  return 'password';
}

export type ApprovalKind = 'submit' | 'send' | 'delete' | 'upload' | 'download' | 'site' | 'other';

const SEND = /\bsend\b|αποστολ|αποστείλ|αποστειλ|στείλ|στειλ|senden|absenden|abschicken/i;

/** The protocol's kind for a write card the layer opened. */
export function approvalKind(data: { category?: unknown; target?: unknown; reason?: unknown }): ApprovalKind {
  if (data.category === 'delete') return 'delete';
  if (data.category === 'upload') return 'upload';
  if (data.category === 'submit') return SEND.test(`${data.target ?? ''} ${data.reason ?? ''}`) ? 'send' : 'submit';
  return 'other';
}

/** The cost of the usage in USD by the price table; non-cached input is the total input less the cached parts. */
export function costUsd(model: string, usage: Usage): number {
  const price = ANTHROPIC_PRICES.find(p => p.match.test(model)) ?? FALLBACK_PRICE;
  const fresh = Math.max(0, usage.input - usage.cacheRead - usage.cacheWrite);
  return (
    (fresh * price.input +
      usage.cacheRead * price.cacheRead +
      usage.cacheWrite * price.cacheWrite +
      usage.output * price.output) /
    1_000_000
  );
}

/**
 * The configured model a task asks for. "default" (or nothing) is the model chosen in Settings, the one the side panel
 * starts with; "haiku", "sonnet" or "opus" pick the first such model of an Anthropic provider; anything else must be a
 * configured model's exact name, of any provider. Null when none is configured.
 */
export function pickModel(
  providers: ReadonlyArray<{ id: string; kind: string; models: ReadonlyArray<{ name: string }> }>,
  wanted: unknown,
  fallback?: ModelRef | null,
): ModelRef | null {
  const w = typeof wanted === 'string' ? wanted.trim().toLowerCase() : '';
  if (!w || w === 'default') {
    const p = fallback && providers.find(p => p.id === fallback.providerId);
    return p && p.models.some(m => m.name === fallback.model) ? fallback : null;
  }
  const family = w === 'haiku' || w === 'sonnet' || w === 'opus';
  for (const p of providers) {
    if (family && p.kind !== 'anthropic') continue;
    const m = p.models.find(m => (family ? m.name.toLowerCase().includes(`-${w}-`) : m.name.toLowerCase() === w));
    if (m) return { providerId: p.id, model: m.name };
  }
  return null;
}

/** A short line for a tool the agent started, at most 300 characters. */
export function stepText(tool: string, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  const what = [a.intent, a.url, a.action, a.text && tool !== 'type' && tool !== 'set' ? a.text : undefined].find(
    v => typeof v === 'string' && v.trim(),
  );
  const line = what ? `${tool}: ${String(what).replace(/\s+/g, ' ').trim()}` : tool;
  return line.length > 300 ? `${line.slice(0, 299)}…` : line;
}

/** The file's name without any folder: the bridge looks it up in its downloads folder by name only. */
export function baseName(path: string): string {
  return path.split(/[/\\]/).pop() ?? '';
}
