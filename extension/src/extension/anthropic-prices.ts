// Copyright 2026 Clickwhisper contributors
// SPDX-License-Identifier: Apache-2.0
// Anthropic prices in USD per million tokens, for the cost limit of tasks that come from the bridge (native-channel.ts).
// ΠΡΕΠΕΙ ΝΑ ΕΛΕΓΧΘΟΥΝ: taken from https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-15 (5.5 rows)
// and from memory for the 4.x rows. Check them against that page before relying on the limit, and after every new model.
// The first row whose pattern matches the model id wins; an unknown model is charged at the most expensive row, so the
// limit stops a task early rather than late.

export interface Price {
  match: RegExp;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export const ANTHROPIC_PRICES: Price[] = [
  // shortcut: Haiku 5.5 costs 5x more for prompts over 100k tokens; the lower tier is used here. Upgrade if tasks get long.
  { match: /haiku-5/, input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  { match: /sonnet-5/, input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  { match: /opus-5/, input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  { match: /haiku-4/, input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  { match: /sonnet-4/, input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  { match: /opus-4-[5-9]/, input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  { match: /opus-4/, input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
];

/** Charged for a model no row matches. */
export const FALLBACK_PRICE: Price = ANTHROPIC_PRICES[ANTHROPIC_PRICES.length - 1];
