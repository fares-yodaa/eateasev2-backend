import { describe, it, expect } from 'vitest';
import { findIngredient, hasUnmatchedNote, UNMATCHED_NOTE } from '../src/services/ingredientMatcher.js';

const catalogue = ['Butter', 'Eggs', 'Eggplant', 'Fresh milk', 'Egyptian rice', 'Olive oil', 'Sunflower oil', 'Tomatoes', 'Tomato paste', 'Potatoes', 'Garlic', 'Bell peppers', 'Chicken breast', 'Minced beef', 'Yogurt (laban)', 'Radishes', 'Molasses'].map((name, id) => ({ id, name }));
const match = (name) => findIngredient(name, catalogue)?.name ?? null;

describe('ingredient matching', () => {
  it.each(['Peanut Butter', 'Coconut Milk', 'Almond Milk', 'Rice Noodles', 'Egg Noodles', 'Sesame Seed Oil', 'Butter Beans', 'Prawns'])('does not guess for %s', (name) => {
    expect(match(name)).toBeNull();
  });

  it.each([['Butter', 'Butter'], ['Egg', 'Eggs'], ['Egg Plants', 'Eggplant'], ['Milk', 'Fresh milk'], ['Rice', 'Egyptian rice'], ['Chopped Tomatoes', 'Tomatoes'], ['Potatoes', 'Potatoes'], ['Garlic Clove', 'Garlic'], ['Red Pepper', 'Bell peppers'], ['Chicken Breasts', 'Chicken breast'], ['Ground Beef', 'Minced beef'], ['Vegetable Oil', 'Sunflower oil'], ['Tomato Puree', 'Tomato paste'], ['Radish', 'Radishes']])('matches %s to %s', (name, expected) => {
    expect(match(name)).toBe(expected);
  });

  it('recognises the note that blocks publishing', () => {
    expect(hasUnmatchedNote(UNMATCHED_NOTE + ' Peanut Butter (100g).')).toBe(true);
    expect(hasUnmatchedNote('A normal description')).toBe(false);
    expect(hasUnmatchedNote(null)).toBe(false);
  });
});
