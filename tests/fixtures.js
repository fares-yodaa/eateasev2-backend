// Tiny catalogue used by the planner unit tests (no database needed).
export const ingredients = [
  { id: 1, name: 'Chicken thighs', baseUnit: 'g', allergens: [], animal: 'meat', substituteId: null },
  { id: 2, name: 'Basmati rice', baseUnit: 'g', allergens: [], animal: 'none', substituteId: 3 },
  { id: 3, name: 'Egyptian rice', baseUnit: 'g', allergens: [], animal: 'none', substituteId: null },
  { id: 4, name: 'Red lentils', baseUnit: 'g', allergens: [], animal: 'none', substituteId: null },
  { id: 5, name: 'Arabic bread', baseUnit: 'g', allergens: ['gluten'], animal: 'none', substituteId: null },
  { id: 6, name: 'Eggs', baseUnit: 'pc', allergens: ['egg'], animal: 'egg', substituteId: null },
  { id: 7, name: 'Labneh', baseUnit: 'g', allergens: ['dairy'], animal: 'dairy', substituteId: null },
  { id: 8, name: 'Tomatoes', baseUnit: 'g', allergens: [], animal: 'none', substituteId: null },
  { id: 9, name: 'Pine nuts', baseUnit: 'g', allergens: ['nuts'], animal: 'none', substituteId: 10 },
  { id: 10, name: 'Almonds', baseUnit: 'g', allergens: ['nuts'], animal: 'none', substituteId: null },
  { id: 11, name: 'Lamb shoulder', baseUnit: 'g', allergens: [], animal: 'meat', substituteId: 1 },
  { id: 12, name: 'Mushrooms', baseUnit: 'g', allergens: [], animal: 'none', substituteId: null },
];

const ri = (pairs) => pairs.map(([ingredientId, quantity]) => ({ ingredientId, quantity }));
export const recipes = [
  { id: 101, title: 'Labneh plate', mealType: 'breakfast', cuisine: 'Jordanian', prepMinutes: 10, servings: 4, ingredients: ri([[7, 300], [5, 400], [8, 300]]) },
  { id: 102, title: 'Shakshuka', mealType: 'breakfast', cuisine: 'Levantine', prepMinutes: 25, servings: 4, ingredients: ri([[6, 8], [8, 800], [5, 300]]) },
  { id: 201, title: 'Chicken & rice', mealType: 'main', cuisine: 'Jordanian', prepMinutes: 60, servings: 4, ingredients: ri([[1, 1000], [2, 500], [8, 300]]) },
  { id: 202, title: 'Lentil soup', mealType: 'main', cuisine: 'Jordanian', prepMinutes: 35, servings: 4, ingredients: ri([[4, 400], [8, 200], [5, 300]]) },
  { id: 203, title: 'Lamb mansaf', mealType: 'main', cuisine: 'Jordanian', prepMinutes: 120, servings: 4, ingredients: ri([[11, 1500], [3, 600], [9, 50]]) },
  { id: 204, title: 'Tomato rice', mealType: 'main', cuisine: 'Levantine', prepMinutes: 30, servings: 4, ingredients: ri([[3, 500], [8, 600]]) },
  { id: 205, title: 'Mushroom rice', mealType: 'main', cuisine: 'Italian', prepMinutes: 30, servings: 4, ingredients: ri([[2, 400], [12, 500]]) },
];

const p = (id, ingredientId, packQty, price, stock = 50) => ({ id, ingredientId, name: 'P' + id, category: 'Cat', packLabel: packQty + '', packQty, price, stock });
export const products = [
  p(1, 1, 1000, 3.2), p(2, 2, 1000, 1.75), p(3, 3, 1000, 1.05), p(4, 4, 1000, 1.2), p(5, 5, 1000, 0.4),
  p(6, 6, 30, 3.1), p(7, 7, 500, 1.65), p(8, 8, 1000, 0.6), p(9, 9, 100, 3.5), p(10, 10, 200, 2.2),
  p(11, 11, 1000, 10.5), p(12, 12, 250, 1.05),
  p(13, 2, 1000, 2.5), // a second, pricier basmati that must never be chosen
  p(14, 4, 1000, 0.5, 0), // cheaper lentils but OUT OF STOCK -> ignored
];
