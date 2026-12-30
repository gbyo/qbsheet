import { describe, expect, it } from 'vitest';
import { sealFor } from '../src/mailbox';

describe('sealed messages', () => {
  it('opens what Director sealed, and uses the same place in the mailbox', async () => {
    // From crates/qb-link/src/seal.rs.
    const seal = await sealFor('05'.repeat(16));
    expect(seal.slot).toBe('9b0cc8079f969dbdab7efd9f895644fa');
    const sealed = 'BwcHBwcHBwcHBwcH9Bg1Qgzr-ko7WllxE-vHahjkA4OuQZD2sSI';
    expect(await seal.open('state', sealed)).toBe('Round 6 é');
    await expect(seal.open('to-room', sealed)).rejects.toThrow();
  });
  it('seals long text and opens it only with the same card', async () => {
    const [one, other] = await Promise.all([sealFor('01'.repeat(16)), sealFor('02'.repeat(16))]);
    const text = 'Lakeside É 😀'.repeat(20_000);
    const sealed = await one.close('parcel', text);
    expect(sealed).not.toContain('Lakeside');
    expect(await one.open('parcel', sealed)).toBe(text);
    await expect(other.open('parcel', sealed)).rejects.toThrow();
  });
});
