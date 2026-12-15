// Copyright 2026 Clickwhisper contributors
// SPDX-License-Identifier: Apache-2.0
// A card number typed into any field is the user's step under handover, not only in fields named like card fields.
import { describe, expect, it } from 'vitest';
import { LayerError } from '../../../protocol/errors';
import { refuseCardNumber } from '../text';

const ctx = (handover: boolean) =>
  ({
    session: { handover },
    controller: { host: { tabs: { get: async () => ({ url: 'https://the-internet.example/login' }) } } },
    tab: () => ({ tabId: 1 }),
  }) as never;

describe('refuseCardNumber', () => {
  it('refuses a card number in a plain field as a payment step', async () => {
    const error = await refuseCardNumber(ctx(true), ' 4242 4242 4242 4242 ', 'textbox «Username»').catch(e => e);
    expect(error).toBeInstanceOf(LayerError);
    expect(error.code).toBe('USER_STEP');
    expect(error.details).toMatchObject({ reason: 'pay', target: 'textbox «Username»' });
  });

  it('lets other text through, and leaves sessions without handover alone', async () => {
    await expect(refuseCardNumber(ctx(true), 'tomsmith', 'textbox «Username»')).resolves.toBeUndefined();
    await expect(refuseCardNumber(ctx(true), '1234 5678 9012 3456', 'textbox')).resolves.toBeUndefined(); // fails Luhn
    await expect(refuseCardNumber(ctx(false), '4242424242424242', 'textbox')).resolves.toBeUndefined();
  });
});
