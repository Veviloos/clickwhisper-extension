// Copyright 2026 Clickwhisper contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMITS,
  allowPolicy,
  approvalKind,
  baseName,
  costUsd,
  forbiddenKind,
  hostOf,
  limitExceeded,
  limitsOf,
  needsSiteApproval,
  pickModel,
  stepText,
} from '../external-policy';

describe('site allowlist', () => {
  it('allows listed hosts and their subdomains, asks for the rest', () => {
    const list = ['example.com', 'wikipedia.org'];
    expect(needsSiteApproval('https://example.com/a', list)).toBe(false);
    expect(needsSiteApproval('https://www.example.com/a', list)).toBe(false);
    expect(needsSiteApproval('https://de.wikipedia.org/wiki/X', list)).toBe(false);
    expect(needsSiteApproval('https://evil-example.com/', list)).toBe(true);
    expect(needsSiteApproval('https://example.com.evil.test/', list)).toBe(true);
    expect(needsSiteApproval('https://bank.test/', list)).toBe(true);
  });
  it('asks for every site when the list is empty, and never allows file: or chrome:', () => {
    expect(allowPolicy([])).toEqual(['nothing.invalid']);
    expect(needsSiteApproval('https://example.com/', [])).toBe(true);
    expect(needsSiteApproval('file:///Users/x/secret.txt', ['example.com'])).toBe(true);
    expect(needsSiteApproval('chrome://settings', ['example.com'])).toBe(true);
    expect(needsSiteApproval('about:blank', [])).toBe(false);
  });
  it('takes the host of an approved address', () => {
    expect(hostOf('https://Shop.Example.com:8443/x?y')).toBe('shop.example.com');
    expect(hostOf('not a url')).toBeNull();
  });
});

describe('protected steps', () => {
  it('maps the layer’s user steps to forbidden kinds', () => {
    expect(forbiddenKind({ reason: 'pay', target: 'button "Pay"' })).toBe('payment');
    expect(forbiddenKind({ reason: 'grant', target: 'button "Allow"' })).toBe('permission_grant');
    expect(forbiddenKind({ reason: 'secret', target: 'textbox "Password"' })).toBe('password');
    expect(forbiddenKind({ reason: 'secret', target: 'textbox "Κωδικός πρόσβασης"' })).toBe('password');
    expect(forbiddenKind({ reason: 'secret', target: 'textbox "One-time code"' })).toBe('2fa');
    expect(forbiddenKind({ reason: 'secret', target: 'textbox "Verification code"' })).toBe('2fa');
    expect(forbiddenKind({ reason: 'secret', target: 'textbox "Card number"' })).toBe('payment');
    expect(forbiddenKind({ reason: 'secret', target: 'textbox "Security code"' })).toBe('payment');
    expect(forbiddenKind({ reason: 'prompt', target: 'dialog' })).toBeNull();
  });
});

describe('approval kinds', () => {
  it('names write cards', () => {
    expect(approvalKind({ category: 'delete' })).toBe('delete');
    expect(approvalKind({ category: 'upload' })).toBe('upload');
    expect(approvalKind({ category: 'submit', target: 'button "Send"' })).toBe('send');
    expect(approvalKind({ category: 'submit', target: 'button "Αποστολή"' })).toBe('send');
    expect(approvalKind({ category: 'submit', target: 'button "Save"' })).toBe('submit');
    expect(approvalKind({ category: 'script' })).toBe('other');
  });
});

describe('limits', () => {
  it('has no limit unless one is given', () => {
    expect(limitExceeded({ elapsedMs: 10 * 3_600_000, usd: 500, steps: 10_000 }, limitsOf({}))).toBeNull();
  });

  it('fills missing or invalid limits with the defaults', () => {
    expect(limitsOf(undefined)).toEqual(DEFAULT_LIMITS);
    expect(limitsOf({ maxMinutes: 5, maxUsd: -1, maxSteps: 'x' })).toEqual({ ...DEFAULT_LIMITS, maxMinutes: 5 });
  });
  it('reports the first limit gone over', () => {
    const limits = { maxMinutes: 10, maxUsd: 0.2, maxSteps: 20 };
    expect(limitExceeded({ elapsedMs: 60_000, usd: 0.1, steps: 5 }, limits)).toBeNull();
    expect(limitExceeded({ elapsedMs: 10 * 60_000 + 1, usd: 0, steps: 0 }, limits)).toMatch(/Time/);
    expect(limitExceeded({ elapsedMs: 0, usd: 0.21, steps: 0 }, limits)).toMatch(/Cost/);
    expect(limitExceeded({ elapsedMs: 0, usd: 0, steps: 21 }, limits)).toMatch(/Step/);
  });
});

describe('cost', () => {
  it('prices non-cached input, cache reads and writes, and output', () => {
    // Sonnet 4.x row: $3 in, $15 out, $0.30 cache read, $3.75 cache write per million.
    const usd = costUsd('claude-sonnet-4-6', {
      input: 1_300_000,
      output: 100_000,
      cacheRead: 200_000,
      cacheWrite: 100_000,
    });
    expect(usd).toBeCloseTo(3 + 0.06 + 0.375 + 1.5, 6);
  });
  it('charges an unknown model at the most expensive row', () => {
    expect(costUsd('claude-unknown', { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 })).toBe(15);
  });
});

describe('model choice', () => {
  const providers = [
    { id: 'o', kind: 'openai', models: [{ name: 'gpt-5' }] },
    { id: 'a', kind: 'anthropic', models: [{ name: 'claude-haiku-4-5' }, { name: 'claude-sonnet-4-6' }] },
  ];
  it("picks an Anthropic model by family, or any provider's model by exact name", () => {
    expect(pickModel(providers, 'Sonnet')).toEqual({ providerId: 'a', model: 'claude-sonnet-4-6' });
    expect(pickModel(providers, 'haiku')).toEqual({ providerId: 'a', model: 'claude-haiku-4-5' });
    expect(pickModel(providers, 'claude-haiku-4-5')).toEqual({ providerId: 'a', model: 'claude-haiku-4-5' });
    expect(pickModel(providers, 'GPT-5')).toEqual({ providerId: 'o', model: 'gpt-5' });
    expect(pickModel(providers, 'opus')).toBeNull();
    expect(pickModel(providers, 'gpt-4o')).toBeNull();
  });
  it('uses the default model of Settings for "default" or nothing, if it is still set up', () => {
    const def = { providerId: 'o', model: 'gpt-5' };
    expect(pickModel(providers, 'default', def)).toEqual(def);
    expect(pickModel(providers, undefined, def)).toEqual(def);
    expect(pickModel(providers, 'default', { providerId: 'o', model: 'gone' })).toBeNull();
    expect(pickModel(providers, 'default', null)).toBeNull();
    expect(pickModel([{ id: 'o', kind: 'openai', models: [{ name: 'opus-x-1' }] }], 'opus')).toBeNull();
  });
});

describe('messages', () => {
  it('keeps steps short and never quotes typed text', () => {
    expect(stepText('navigate', { url: 'https://example.com' })).toBe('navigate: https://example.com');
    expect(stepText('type', { text: 'hunter2' })).toBe('type');
    expect(stepText('click', { intent: 'x'.repeat(400) }).length).toBe(300);
  });
  it('sends file names only', () => {
    expect(baseName('/Users/someone/clickwhisper/downloads/report.csv')).toBe('report.csv');
    expect(baseName('C:\\x\\y.pdf')).toBe('y.pdf');
  });
});
