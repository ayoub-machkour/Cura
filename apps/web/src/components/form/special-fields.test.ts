import { PriceCents } from '@cura/shared';
import { describe, expect, it } from 'vitest';
import { centsToInput, inputToCents } from './special-fields';

describe('montants en dirhams ↔ centimes', () => {
  it.each([
    ['250', 25000],
    ['250,5', 25050],
    ['250,50', 25050],
    ['250.50', 25050],
    ['1 200', 120000],
    ['0', 0],
    ['0,10', 10],
  ])('« %s » → %i centimes, sans erreur d’arrondi', (text, cents) => {
    expect(inputToCents(text)).toBe(cents);
  });

  it('vide → absent ; saisie invalide → NaN (refusée par le schéma partagé)', () => {
    expect(inputToCents('')).toBeUndefined();
    for (const bad of ['12,345', '-5', 'abc', '1,2,3']) {
      expect(inputToCents(bad)).toBeNaN();
      expect(PriceCents.safeParse(inputToCents(bad)).success).toBe(false);
    }
  });

  it('affichage français', () => {
    expect(centsToInput(25050)).toBe('250,50');
    expect(centsToInput(0)).toBe('0,00');
    expect(centsToInput(undefined)).toBe('');
  });
});
