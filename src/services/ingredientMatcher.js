// Matches ingredient names from TheMealDB to our catalogue.
// Only whole names (or a known synonym) match. A partial match such as "Peanut Butter" -> "Butter" would
// give the recipe the wrong allergens, so anything uncertain is reported as unmatched for the admin to check.

const DESCRIPTORS = new Set(['fresh', 'freshly', 'chopped', 'sliced', 'diced', 'grated', 'crushed', 'large', 'medium', 'small', 'ripe', 'raw', 'boneless', 'skinless']);

// TheMealDB name -> catalogue name (both compared after normalising)
const SYNONYMS = {
  'beef mince': 'Minced beef',
  'ground beef': 'Minced beef',
  'chicken mince': 'Minced chicken',
  'ground chicken': 'Minced chicken',
  'lamb': 'Lamb shoulder',
  'tuna': 'Canned tuna',
  'whole milk': 'Fresh milk',
  'milk': 'Fresh milk',
  'yogurt': 'Yogurt (laban)',
  'natural yogurt': 'Yogurt (laban)',
  'plain yogurt': 'Yogurt (laban)',
  'halloumi': 'Halloumi cheese',
  'unsalted butter': 'Butter',
  'salted butter': 'Butter',
  'rice': 'Egyptian rice',
  'white rice': 'Egyptian rice',
  'bulgur wheat': 'Bulgur',
  'lentil': 'Red lentils',
  'chickpea': 'Canned chickpeas',
  'plain flour': 'Flour',
  'all purpose flour': 'Flour',
  'oat': 'Rolled oats',
  'extra virgin olive oil': 'Olive oil',
  'vegetable oil': 'Sunflower oil',
  'oil': 'Sunflower oil',
  'red onion': 'Onions',
  'garlic clove': 'Garlic',
  'clove garlic': 'Garlic',
  'aubergine': 'Eggplant',
  'egg plant': 'Eggplant',
  'courgette': 'Zucchini',
  'red pepper': 'Bell peppers',
  'green pepper': 'Bell peppers',
  'yellow pepper': 'Bell peppers',
  'tomato puree': 'Tomato paste',
  'chicken stock cube': 'Chicken stock cubes',
  'pine nut': 'Pine nuts',
};

const singular = (word) => (/(?:[^aeiou]o|ss|sh|ch|x)es$/.test(word) ? word.slice(0, -2) : /[^aeiou]ies$/.test(word) ? word.slice(0, -3) + 'y' : /[^sui]s$/.test(word) ? word.slice(0, -1) : word);

export function normaliseName(name) {
  const words = name.toLowerCase().replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const core = words.filter((w) => !DESCRIPTORS.has(w));
  return (core.length ? core : words).map(singular).join(' ');
}

export function findIngredient(name, catalogue) {
  const wanted = normaliseName(name);
  const target = normaliseName(SYNONYMS[wanted] || name);
  return catalogue.find((i) => normaliseName(i.name) === target) || null;
}

// Marks a draft whose original recipe has ingredients we do not stock. It cannot be published until an
// admin has dealt with them and removed the note, because their allergens are unknown to EatEase.
export const UNMATCHED_NOTE = 'Not in the EatEase catalogue:';
export const hasUnmatchedNote = (description) => (description || '').includes(UNMATCHED_NOTE);
