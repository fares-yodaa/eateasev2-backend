// Builds db/schema.sql = db/schema-ddl.sql + realistic Jordanian seed data.
// Usage: node scripts/build-schema.js   (re-run after editing the data below)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
const arr = (a) => (a.length ? "ARRAY[" + a.map(q).join(',') + "]::text[]" : "'{}'::text[]");

// Demo password for every seeded account (documented in README): Password123!
const HASH = bcrypt.hashSync('Password123!', 10);

const users = [
  ['EatEase Admin', 'admin@eatease.jo', 'admin', '+962 79 000 0001', 'Amman'],
  ['Lina Haddad', 'lina@example.com', 'shopper', '+962 79 555 0142', 'Amman'],
  ['Omar Khalil', 'omar@example.com', 'shopper', '+962 78 555 0199', 'Zarqa'],
  ['Rana Saleh', 'rana@example.com', 'shopper', null, 'Irbid'],
  ['Carrefour Manager', 'manager@carrefour.jo', 'supermarket', '+962 6 500 1000', 'Amman'],
  ['Cozmo Manager', 'manager@cozmo.jo', 'supermarket', '+962 6 500 2000', 'Amman'],
  ['Safeway Manager', 'manager@safeway.jo', 'supermarket', '+962 6 500 3000', 'Amman'],
  ['Sameh Mall Manager', 'manager@samehmall.jo', 'supermarket', '+962 5 500 4000', 'Zarqa'],
  ['Al-Salam Market Owner', 'owner@alsalam.jo', 'supermarket', '+962 2 500 5000', 'Irbid'],
];

// [name, branch, city, address, ownerEmail, status, priceFactor, missing ingredient keys]
const stores = [
  ['Carrefour', 'City Mall', 'Amman', 'King Abdullah II St, City Mall', 'manager@carrefour.jo', 'active', 1.0, []],
  ['Cozmo', 'Sweifieh', 'Amman', 'Wakalat St, Sweifieh', 'manager@cozmo.jo', 'active', 1.08, ['jameed', 'shrak']],
  ['Safeway', 'Shmeisani', 'Amman', 'Abdul Hameed Sharaf St, Shmeisani', 'manager@safeway.jo', 'active', 1.05, ['freekeh']],
  ['Sameh Mall', 'Zarqa', 'Zarqa', 'Al-Jaish St, New Zarqa', 'manager@samehmall.jo', 'active', 0.93, ['halloumi', 'mushrooms']],
  ['Al-Salam Market', 'Irbid', 'Irbid', 'University St, Irbid', 'owner@alsalam.jo', 'pending', 0.97, []],
];

// key: [name, category, unit, allergens, animal, packQty, packLabel, basePriceJOD, substituteKey, productName]
const I = {
  chicken_breast: ['Chicken breast', 'Meat & poultry', 'g', [], 'meat', 1000, '1 kg', 4.6, 'chicken_thigh', 'Fresh chicken breast fillet'],
  chicken_thigh: ['Chicken thighs', 'Meat & poultry', 'g', [], 'meat', 1000, '1 kg', 3.2, null, 'Fresh chicken thighs'],
  beef_mince: ['Minced beef', 'Meat & poultry', 'g', [], 'meat', 500, '500 g', 4.25, 'chicken_mince', 'Local minced beef'],
  chicken_mince: ['Minced chicken', 'Meat & poultry', 'g', [], 'meat', 500, '500 g', 2.6, null, 'Minced chicken'],
  lamb: ['Lamb shoulder', 'Meat & poultry', 'g', [], 'meat', 1000, '1 kg', 10.5, 'chicken_thigh', 'Local lamb shoulder'],
  tuna: ['Canned tuna', 'Pantry', 'g', ['fish'], 'fish', 160, '160 g', 0.95, null, 'Light tuna in oil'],
  eggs: ['Eggs', 'Dairy & eggs', 'pc', ['egg'], 'egg', 30, '30 pcs', 3.1, null, 'Fresh eggs tray'],
  milk: ['Fresh milk', 'Dairy & eggs', 'ml', ['dairy'], 'dairy', 1000, '1 L', 0.95, null, 'Full cream fresh milk'],
  laban: ['Yogurt (laban)', 'Dairy & eggs', 'g', ['dairy'], 'dairy', 1000, '1 kg', 1.1, null, 'Plain yogurt laban'],
  labneh: ['Labneh', 'Dairy & eggs', 'g', ['dairy'], 'dairy', 500, '500 g', 1.65, null, 'Labneh'],
  white_cheese: ['Akkawi cheese', 'Dairy & eggs', 'g', ['dairy'], 'dairy', 500, '500 g', 2.6, null, 'Akkawi white cheese'],
  halloumi: ['Halloumi cheese', 'Dairy & eggs', 'g', ['dairy'], 'dairy', 250, '250 g', 2.1, 'white_cheese', 'Halloumi cheese'],
  butter: ['Butter', 'Dairy & eggs', 'g', ['dairy'], 'dairy', 200, '200 g', 1.55, null, 'Unsalted butter'],
  jameed: ['Jameed', 'Dairy & eggs', 'g', ['dairy'], 'dairy', 250, '250 g', 3.25, null, 'Karaki jameed (dried yogurt)'],
  rice_basmati: ['Basmati rice', 'Grains & bread', 'g', [], 'none', 1000, '1 kg', 1.75, 'rice_egyptian', 'Basmati rice'],
  rice_egyptian: ['Egyptian rice', 'Grains & bread', 'g', [], 'none', 1000, '1 kg', 1.05, null, 'Egyptian short-grain rice'],
  bulgur: ['Bulgur', 'Grains & bread', 'g', ['gluten'], 'none', 1000, '1 kg', 0.85, null, 'Fine bulgur'],
  freekeh: ['Freekeh', 'Grains & bread', 'g', ['gluten'], 'none', 1000, '1 kg', 2.4, 'bulgur', 'Green freekeh'],
  lentils_red: ['Red lentils', 'Pantry', 'g', [], 'none', 1000, '1 kg', 1.2, null, 'Split red lentils'],
  lentils_brown: ['Brown lentils', 'Pantry', 'g', [], 'none', 1000, '1 kg', 1.25, null, 'Whole brown lentils'],
  chickpeas_can: ['Canned chickpeas', 'Pantry', 'g', [], 'none', 400, '400 g', 0.45, null, 'Boiled chickpeas can'],
  fava_can: ['Canned fava beans', 'Pantry', 'g', [], 'none', 400, '400 g', 0.45, null, 'Foul medames can'],
  pasta: ['Spaghetti', 'Grains & bread', 'g', ['gluten'], 'none', 500, '500 g', 0.55, null, 'Spaghetti No. 5'],
  vermicelli: ['Vermicelli', 'Grains & bread', 'g', ['gluten'], 'none', 500, '500 g', 0.5, null, 'Vermicelli (shairieh)'],
  flour: ['Flour', 'Grains & bread', 'g', ['gluten'], 'none', 1000, '1 kg', 0.55, null, 'All-purpose flour'],
  oats: ['Rolled oats', 'Grains & bread', 'g', ['gluten'], 'none', 500, '500 g', 1.25, null, 'Rolled oats'],
  arabic_bread: ['Arabic bread', 'Grains & bread', 'g', ['gluten'], 'none', 1000, '1 kg bag', 0.4, null, 'Arabic bread (khubz)'],
  taboon: ['Taboon bread', 'Grains & bread', 'g', ['gluten'], 'none', 600, '600 g', 0.75, 'arabic_bread', 'Taboon bread'],
  shrak: ['Shrak bread', 'Grains & bread', 'g', ['gluten'], 'none', 500, '500 g', 0.6, 'arabic_bread', 'Shrak bread'],
  falafel_mix: ['Falafel mix', 'Pantry', 'g', [], 'none', 400, '400 g', 1.1, null, 'Falafel mix'],
  tahini: ['Tahini', 'Pantry', 'g', ['sesame'], 'none', 400, '400 g', 1.6, null, 'Tahini'],
  olive_oil: ['Olive oil', 'Pantry', 'ml', [], 'none', 1000, '1 L', 5.5, 'sunflower_oil', 'Jordanian extra virgin olive oil'],
  sunflower_oil: ['Sunflower oil', 'Pantry', 'ml', [], 'none', 1800, '1.8 L', 2.4, null, 'Sunflower oil'],
  tomato: ['Tomatoes', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 0.6, null, 'Tomatoes'],
  cucumber: ['Cucumbers', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 0.55, null, 'Cucumbers'],
  onion: ['Onions', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 0.45, null, 'Red onions'],
  potato: ['Potatoes', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 0.5, null, 'Potatoes'],
  garlic: ['Garlic', 'Vegetables & fruit', 'g', [], 'none', 250, '250 g', 0.55, null, 'Garlic'],
  eggplant: ['Eggplant', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 0.6, null, 'Eggplant'],
  cauliflower: ['Cauliflower', 'Vegetables & fruit', 'g', [], 'none', 1200, '1 head', 0.8, null, 'Cauliflower'],
  zucchini: ['Zucchini', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 0.75, null, 'Zucchini (kousa)'],
  bell_pepper: ['Bell peppers', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 1.2, null, 'Bell peppers'],
  carrot: ['Carrots', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 0.5, null, 'Carrots'],
  green_beans: ['Green beans', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 1.1, null, 'Green beans'],
  okra: ['Frozen okra', 'Frozen', 'g', [], 'none', 400, '400 g', 0.95, null, 'Frozen baby okra'],
  molokhia: ['Frozen molokhia', 'Frozen', 'g', [], 'none', 400, '400 g', 1.0, null, 'Frozen chopped molokhia'],
  spinach: ['Spinach', 'Vegetables & fruit', 'g', [], 'none', 500, '500 g', 0.7, null, 'Fresh spinach'],
  cabbage: ['Cabbage', 'Vegetables & fruit', 'g', [], 'none', 1500, '1 head', 0.6, null, 'White cabbage'],
  mushrooms: ['Mushrooms', 'Vegetables & fruit', 'g', [], 'none', 250, '250 g', 1.05, null, 'White mushrooms'],
  lettuce: ['Lettuce', 'Vegetables & fruit', 'pc', [], 'none', 1, '1 head', 0.4, null, 'Romaine lettuce'],
  lemon: ['Lemons', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 0.9, null, 'Lemons'],
  parsley: ['Parsley', 'Vegetables & fruit', 'pc', [], 'none', 1, '1 bunch', 0.15, null, 'Parsley bunch'],
  mint: ['Mint', 'Vegetables & fruit', 'pc', [], 'none', 1, '1 bunch', 0.15, null, 'Mint bunch'],
  banana: ['Bananas', 'Vegetables & fruit', 'g', [], 'none', 1000, '1 kg', 0.95, null, 'Bananas'],
  tomato_paste: ['Tomato paste', 'Pantry', 'g', [], 'none', 400, '400 g', 0.7, null, 'Tomato paste'],
  zaatar: ["Za'atar", 'Spices', 'g', ['sesame'], 'none', 250, '250 g', 1.5, null, "Jordanian za'atar"],
  sumac: ['Sumac', 'Spices', 'g', [], 'none', 100, '100 g', 0.65, null, 'Sumac'],
  baharat: ['Seven spices', 'Spices', 'g', [], 'none', 100, '100 g', 0.6, null, 'Seven spices (baharat)'],
  stock_cubes: ['Chicken stock cubes', 'Pantry', 'pc', [], 'meat', 8, '8 cubes', 0.75, null, 'Chicken stock cubes'],
  almonds: ['Almonds', 'Pantry', 'g', ['nuts'], 'none', 200, '200 g', 2.2, null, 'Blanched almonds'],
  pine_nuts: ['Pine nuts', 'Pantry', 'g', ['nuts'], 'none', 100, '100 g', 3.5, 'almonds', 'Pine nuts'],
  honey: ['Honey', 'Pantry', 'g', [], 'none', 500, '500 g', 3.0, null, 'Natural honey'],
};

// [title, type, cuisine, minutes, description, [[key, qty]...], [steps]]  (quantities are for 4 servings)
const R = [
  ['Foul medames', 'breakfast', 'Jordanian', 15, 'Warm fava beans with lemon, garlic and olive oil.', [['fava_can', 800], ['olive_oil', 30], ['lemon', 100], ['garlic', 10], ['tomato', 200], ['arabic_bread', 400]], ['Warm the beans with a splash of water.', 'Mash lightly with garlic and lemon juice.', 'Top with olive oil and chopped tomato.', 'Serve with warm bread.']],
  ['Hummus with warm bread', 'breakfast', 'Levantine', 15, 'Creamy hummus with tahini and lemon.', [['chickpeas_can', 800], ['tahini', 120], ['lemon', 100], ['garlic', 10], ['olive_oil', 30], ['arabic_bread', 400], ['parsley', 1]], ['Blend chickpeas with tahini, lemon and garlic.', 'Loosen with a little cold water.', 'Finish with olive oil and parsley.', 'Serve with bread.']],
  ["Labneh & za'atar plate", 'breakfast', 'Jordanian', 10, "Labneh with za'atar, olive oil and fresh vegetables.", [['labneh', 300], ['zaatar', 40], ['olive_oil', 60], ['cucumber', 300], ['tomato', 300], ['arabic_bread', 400]], ['Spread labneh on a plate.', "Sprinkle za'atar and drizzle oil.", 'Slice the vegetables.', 'Serve with bread.']],
  ['Shakshuka', 'breakfast', 'Levantine', 25, 'Eggs poached in a spiced tomato and pepper sauce.', [['eggs', 8], ['tomato', 800], ['onion', 200], ['bell_pepper', 200], ['garlic', 10], ['olive_oil', 30], ['arabic_bread', 300]], ['Soften onion, pepper and garlic in oil.', 'Add chopped tomatoes and simmer 10 minutes.', 'Crack in the eggs, cover and cook until set.', 'Serve with bread.']],
  ['Falafel wraps', 'breakfast', 'Jordanian', 30, 'Crispy falafel in bread with tahini sauce.', [['falafel_mix', 400], ['sunflower_oil', 300], ['arabic_bread', 400], ['tomato', 200], ['cucumber', 200], ['tahini', 80], ['lettuce', 1]], ['Mix falafel powder with water and rest 15 minutes.', 'Shape and fry until golden.', 'Thin tahini with lemon water.', 'Wrap with salad and sauce.']],
  ['Oats with banana & honey', 'breakfast', 'International', 10, 'Warm oats cooked in milk with banana.', [['oats', 320], ['milk', 800], ['banana', 400], ['honey', 60]], ['Simmer oats in milk for 5 minutes.', 'Slice the bananas.', 'Top with banana and honey.']],
  ['Cheese & vegetable omelette', 'breakfast', 'International', 15, 'Fluffy omelette with Akkawi cheese and peppers.', [['eggs', 8], ['white_cheese', 150], ['tomato', 200], ['bell_pepper', 150], ['butter', 30], ['arabic_bread', 300]], ['Beat the eggs.', 'Cook peppers in butter, add eggs and cheese.', 'Fold and serve with tomato and bread.']],
  ["Manakish za'atar", 'breakfast', 'Levantine', 40, "Home-made flatbreads topped with za'atar and olive oil.", [['flour', 500], ['zaatar', 80], ['olive_oil', 120], ['tomato', 200], ['cucumber', 200]], ['Make a soft dough and rest 20 minutes.', 'Roll into rounds.', "Spread za'atar mixed with oil.", 'Bake in a hot oven 8 minutes.']],
  ['Grilled halloumi plate', 'breakfast', 'Levantine', 15, 'Pan-grilled halloumi with fresh vegetables.', [['halloumi', 250], ['tomato', 300], ['cucumber', 300], ['arabic_bread', 300], ['olive_oil', 20]], ['Slice and pan-grill the halloumi.', 'Cut the vegetables.', 'Serve warm with bread.']],
  ['Maqluba', 'main', 'Jordanian', 75, 'Upside-down rice with chicken, eggplant and cauliflower.', [['chicken_thigh', 1000], ['rice_basmati', 500], ['eggplant', 700], ['cauliflower', 600], ['tomato', 300], ['onion', 150], ['baharat', 15], ['sunflower_oil', 250], ['laban', 500], ['almonds', 50]], ['Season the chicken and brown it in a deep pot.', 'Fry the eggplant and cauliflower until golden.', 'Rinse the rice and soak it for 15 minutes.', 'Layer tomatoes, chicken, vegetables and rice in the pot.', 'Add hot stock, cover and cook on low heat for 30 minutes.', 'Rest 10 minutes, flip onto a tray and serve with yogurt.']],
  ['Mujaddara with salad', 'main', 'Levantine', 45, 'Lentils and rice topped with crispy onions.', [['lentils_brown', 400], ['rice_egyptian', 250], ['onion', 500], ['olive_oil', 80], ['cucumber', 300], ['tomato', 300], ['laban', 500]], ['Boil the lentils until half cooked.', 'Add rice and cook together.', 'Fry sliced onions until crisp.', 'Serve topped with onions, with salad and yogurt.']],
  ['Lentil soup', 'main', 'Jordanian', 35, 'Smooth red lentil soup with lemon.', [['lentils_red', 400], ['onion', 150], ['carrot', 200], ['potato', 200], ['baharat', 10], ['olive_oil', 30], ['lemon', 100], ['arabic_bread', 300]], ['Soften onion and carrot in oil.', 'Add lentils, potato and water; simmer 25 minutes.', 'Blend smooth and season.', 'Serve with lemon and toasted bread.']],
  ['Chicken shawarma bowls', 'main', 'Levantine', 30, 'Spiced chicken over rice with garlic yogurt.', [['chicken_breast', 800], ['rice_basmati', 400], ['laban', 300], ['garlic', 20], ['tomato', 200], ['cucumber', 200], ['lemon', 100], ['baharat', 15], ['sunflower_oil', 40]], ['Marinate sliced chicken with spices and lemon.', 'Cook the rice.', 'Sear the chicken until charred.', 'Serve over rice with garlic yogurt and salad.']],
  ['Kofta bil saniyeh', 'main', 'Jordanian', 60, 'Baked kofta with potatoes in tomato sauce.', [['beef_mince', 800], ['potato', 800], ['tomato', 600], ['onion', 150], ['parsley', 1], ['tomato_paste', 70], ['baharat', 10], ['arabic_bread', 300]], ['Mix mince with onion, parsley and spices.', 'Press into a tray and top with sliced potato and tomato.', 'Pour over diluted tomato paste.', 'Bake 40 minutes.']],
  ['Musakhan', 'main', 'Palestinian', 70, 'Sumac chicken and onions on taboon bread.', [['chicken_thigh', 1200], ['onion', 1000], ['sumac', 40], ['olive_oil', 200], ['taboon', 600], ['almonds', 50]], ['Roast the seasoned chicken.', 'Cook onions slowly in olive oil with sumac.', 'Spread onions on bread and top with chicken.', 'Bake 10 minutes and garnish with almonds.']],
  ['Mansaf', 'main', 'Jordanian', 120, 'Lamb cooked in jameed sauce over rice and shrak.', [['lamb', 1500], ['jameed', 250], ['rice_egyptian', 600], ['shrak', 300], ['almonds', 60], ['butter', 50], ['baharat', 10]], ['Soak and blend the jameed.', 'Boil the lamb, then simmer it in the jameed sauce.', 'Cook the rice with butter.', 'Layer shrak, rice and lamb; garnish with almonds.']],
  ['Kousa mahshi', 'main', 'Levantine', 90, 'Zucchini stuffed with rice and minced meat.', [['zucchini', 1500], ['rice_egyptian', 300], ['beef_mince', 400], ['tomato', 500], ['tomato_paste', 70], ['garlic', 15], ['mint', 1], ['baharat', 10]], ['Core the zucchini.', 'Mix rice, mince and spices and stuff loosely.', 'Simmer in tomato sauce with garlic and mint for 50 minutes.']],
  ['Freekeh soup with chicken', 'main', 'Jordanian', 50, 'Smoky green wheat soup with shredded chicken.', [['freekeh', 300], ['chicken_breast', 500], ['onion', 150], ['stock_cubes', 2], ['baharat', 10], ['butter', 20]], ['Boil the chicken with stock cubes.', 'Toast freekeh in butter with onion.', 'Add broth and simmer 30 minutes.', 'Add shredded chicken.']],
  ['Chicken kabsa', 'main', 'Gulf', 70, 'Spiced rice with chicken, tomato and carrots.', [['chicken_thigh', 1000], ['rice_basmati', 600], ['tomato', 300], ['onion', 200], ['carrot', 150], ['tomato_paste', 50], ['baharat', 20], ['sunflower_oil', 40], ['almonds', 40]], ['Brown the chicken with onion and spices.', 'Add tomato, paste and water; simmer.', 'Add rice and carrots and cook covered.', 'Garnish with almonds.']],
  ['Tuna tomato pasta', 'main', 'Italian', 25, 'Quick spaghetti with tuna and tomato sauce.', [['pasta', 500], ['tuna', 480], ['tomato', 600], ['garlic', 15], ['olive_oil', 40], ['onion', 100]], ['Cook the spaghetti.', 'Make a quick tomato and garlic sauce.', 'Stir in the tuna.', 'Toss with pasta.']],
  ['Fasolia with rice', 'main', 'Levantine', 60, 'Green bean and tomato stew with vermicelli rice.', [['green_beans', 800], ['beef_mince', 300], ['tomato', 500], ['tomato_paste', 70], ['onion', 150], ['garlic', 15], ['rice_egyptian', 400], ['vermicelli', 50], ['sunflower_oil', 30]], ['Brown mince with onion and garlic.', 'Add beans, tomato and paste; simmer 35 minutes.', 'Toast vermicelli in oil, add rice and water.', 'Serve stew over rice.']],
  ['Bamia with rice', 'main', 'Levantine', 70, 'Okra and lamb in garlicky tomato sauce.', [['okra', 800], ['lamb', 400], ['tomato', 500], ['tomato_paste', 70], ['garlic', 20], ['rice_egyptian', 400], ['vermicelli', 50]], ['Brown the lamb pieces.', 'Add okra, tomato, paste and garlic.', 'Simmer 40 minutes.', 'Serve with vermicelli rice.']],
  ['Molokhia with chicken', 'main', 'Levantine', 60, 'Molokhia stew with chicken, garlic and lemon.', [['molokhia', 800], ['chicken_thigh', 800], ['garlic', 30], ['lemon', 100], ['stock_cubes', 2], ['rice_egyptian', 400], ['vermicelli', 50], ['sunflower_oil', 30]], ['Boil chicken with stock cubes.', 'Add molokhia to the broth and simmer.', 'Fry garlic and stir it in.', 'Serve with rice and lemon.']],
  ['Fattoush with grilled chicken', 'main', 'Levantine', 30, 'Crunchy bread salad with sumac and grilled chicken.', [['chicken_breast', 600], ['lettuce', 1], ['tomato', 400], ['cucumber', 400], ['bell_pepper', 150], ['mint', 1], ['parsley', 1], ['sumac', 15], ['olive_oil', 60], ['arabic_bread', 200], ['lemon', 100]], ['Grill the seasoned chicken.', 'Toast bread pieces until crisp.', 'Chop the vegetables and herbs.', 'Dress with lemon, oil and sumac.']],
  ['Tabbouleh & falafel plate', 'main', 'Levantine', 40, 'Parsley tabbouleh with falafel and tahini.', [['falafel_mix', 400], ['sunflower_oil', 300], ['bulgur', 120], ['parsley', 3], ['mint', 1], ['tomato', 400], ['lemon', 150], ['olive_oil', 60], ['tahini', 80], ['arabic_bread', 300]], ['Soak the bulgur.', 'Chop parsley, mint and tomato finely.', 'Dress with lemon and oil.', 'Fry falafel and serve with tahini.']],
  ['Mnazaleh with rice', 'main', 'Levantine', 50, 'Eggplant and chickpea stew.', [['eggplant', 800], ['chickpeas_can', 400], ['tomato', 600], ['onion', 150], ['garlic', 15], ['olive_oil', 60], ['rice_egyptian', 400]], ['Roast cubed eggplant.', 'Cook onion and garlic, add tomato and chickpeas.', 'Add eggplant and simmer 20 minutes.', 'Serve with rice.']],
  ['Shish tawook with potatoes', 'main', 'Levantine', 45, 'Yogurt-marinated chicken skewers with roast potatoes.', [['chicken_breast', 900], ['laban', 200], ['garlic', 20], ['lemon', 100], ['tomato_paste', 30], ['potato', 800], ['sunflower_oil', 60], ['arabic_bread', 300]], ['Marinate chicken in yogurt, garlic and paste.', 'Roast potato wedges.', 'Grill skewers 12 minutes.', 'Serve with garlic sauce and bread.']],
  ['Spinach fatayer', 'main', 'Levantine', 60, 'Baked triangles filled with lemony spinach.', [['flour', 500], ['spinach', 600], ['onion', 200], ['sumac', 15], ['lemon', 100], ['olive_oil', 100], ['laban', 400]], ['Make dough and rest.', 'Mix spinach, onion, sumac and lemon.', 'Fill and fold into triangles.', 'Bake 20 minutes and serve with yogurt.']],
  ['Batata w bayd', 'main', 'Jordanian', 25, 'Potatoes and eggs pan-fried with onion.', [['potato', 800], ['eggs', 8], ['onion', 150], ['sunflower_oil', 60], ['arabic_bread', 300], ['tomato', 300], ['cucumber', 300]], ['Fry diced potato and onion.', 'Pour in beaten eggs and stir until set.', 'Serve with salad and bread.']],
  ['Chickpea & potato stew', 'main', 'Levantine', 45, 'Hearty vegan stew over rice.', [['chickpeas_can', 800], ['potato', 600], ['tomato', 500], ['onion', 150], ['garlic', 15], ['baharat', 10], ['olive_oil', 40], ['rice_egyptian', 400]], ['Soften onion and garlic.', 'Add potato, tomato and chickpeas.', 'Simmer 25 minutes.', 'Serve with rice.']],
  ['Chicken & mushroom pasta', 'main', 'Italian', 30, 'Creamy spaghetti with chicken and mushrooms.', [['pasta', 500], ['chicken_breast', 500], ['mushrooms', 500], ['milk', 400], ['butter', 40], ['garlic', 15]], ['Cook the pasta.', 'Sear chicken, then mushrooms and garlic in butter.', 'Add milk and reduce to a sauce.', 'Toss with pasta.']],
  ['Malfouf (cabbage rolls)', 'main', 'Levantine', 90, 'Cabbage leaves rolled with rice and meat, cooked with garlic and lemon.', [['cabbage', 1500], ['rice_egyptian', 400], ['beef_mince', 400], ['garlic', 30], ['lemon', 150], ['tomato', 300], ['baharat', 10]], ['Blanch the cabbage leaves.', 'Mix rice, mince and spices.', 'Roll and pack in a pot with tomato.', 'Simmer with garlic and lemon 45 minutes.']],
  ['Sheikh al-mahshi', 'main', 'Levantine', 75, 'Fried eggplant stuffed with mince and pine nuts.', [['eggplant', 1200], ['beef_mince', 500], ['onion', 150], ['tomato', 500], ['tomato_paste', 70], ['pine_nuts', 30], ['sunflower_oil', 200], ['rice_egyptian', 400]], ['Fry whole eggplants until soft.', 'Cook mince with onion and pine nuts.', 'Stuff the eggplants and bake in tomato sauce.', 'Serve with rice.']],
  ['Vegetable rice with laban', 'main', 'Jordanian', 40, 'Buttery rice with vegetables, served with yogurt.', [['rice_basmati', 500], ['carrot', 300], ['bell_pepper', 200], ['zucchini', 300], ['onion', 150], ['butter', 40], ['laban', 500], ['baharat', 10]], ['Soften vegetables in butter.', 'Add rice, spices and water.', 'Cook covered 20 minutes.', 'Serve with yogurt.']],
];

// deterministic pseudo-random so the file is stable between builds
let s = 7;
const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
const round05 = (n) => Math.max(0.05, Math.round(n * 20) / 20);

const out = [];
out.push(fs.readFileSync(path.join(dir, '../db/schema-ddl.sql'), 'utf8'));
out.push('\n-- ===================== SEED DATA =====================\n');
out.push('INSERT INTO users (full_name, email, password_hash, role, phone, city, created_at) VALUES');
out.push(users.map(([n, e, r, p, c], i) => '  (' + [q(n), q(e), q(HASH), q(r), q(p), q(c)].join(', ') + ", NOW() - INTERVAL '" + (60 - i * 3) + " days')").join(',\n') + ';\n');

out.push('INSERT INTO supermarkets (owner_id, name, branch, city, address, phone, status, created_at) VALUES');
out.push(stores.map(([n, b, c, a, e, st], i) => '  ((SELECT id FROM users WHERE email = ' + q(e) + '), ' + [q(n), q(b), q(c), q(a), q('+962 6 5' + (10 + i) + ' 0000'), q(st)].join(', ') + ", NOW() - INTERVAL '" + (50 - i * 8) + " days')").join(',\n') + ';\n');

const keys = Object.keys(I);
out.push('INSERT INTO ingredients (name, category, base_unit, allergens, animal) VALUES');
out.push(keys.map((k) => { const [n, c, u, al, an] = I[k]; return '  (' + [q(n), q(c), q(u), arr(al), q(an)].join(', ') + ')'; }).join(',\n') + ';\n');
for (const k of keys) {
  const sub = I[k][8];
  if (sub) out.push('UPDATE ingredients SET substitute_id = (SELECT id FROM ingredients WHERE name = ' + q(I[sub][0]) + ') WHERE name = ' + q(I[k][0]) + ';');
}
out.push('');

const prodRows = [];
stores.forEach(([sn, sb, , , , , factor, missing]) => {
  for (const k of keys) {
    if (missing.includes(k)) continue;
    const [n, c, u, , , pq, pl, price, , pname] = I[k];
    const p = round05(price * factor * (0.96 + rnd() * 0.08));
    const r = rnd();
    const stock = r < 0.04 ? 0 : r < 0.12 ? Math.floor(rnd() * 8) + 1 : Math.floor(rnd() * 140) + 15;
    prodRows.push('  ((SELECT id FROM supermarkets WHERE name = ' + q(sn) + ' AND branch = ' + q(sb) + '), (SELECT id FROM ingredients WHERE name = ' + q(n) + '), ' +
      [q(pname + ' ' + pl), q(sn === 'Carrefour' ? 'Carrefour' : null), q(c), q(pl), pq, p.toFixed(3), stock].join(', ') + ')');
  }
});
out.push('INSERT INTO products (supermarket_id, ingredient_id, name, brand, category, pack_label, pack_qty, price_jod, stock) VALUES');
out.push(prodRows.join(',\n') + ';\n');

out.push('INSERT INTO recipes (title, meal_type, cuisine, prep_minutes, servings, description, instructions, created_by) VALUES');
out.push(R.map(([t, ty, cu, m, d, , st]) => '  (' + [q(t), q(ty), q(cu), m, 4, q(d), arr(st)].join(', ') + ", (SELECT id FROM users WHERE email = 'admin@eatease.jo'))").join(',\n') + ';\n');
const riRows = [];
for (const [t, , , , , ings] of R) for (const [k, qty] of ings) {
  if (!I[k]) throw new Error('unknown ingredient ' + k + ' in ' + t);
  riRows.push('  ((SELECT id FROM recipes WHERE title = ' + q(t) + '), (SELECT id FROM ingredients WHERE name = ' + q(I[k][0]) + '), ' + qty + ')');
}
out.push('INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity) VALUES');
out.push(riRows.join(',\n') + ';\n');

out.push("INSERT INTO shopper_preferences (user_id, household_size, budget_jod, period_days, meals_per_day, diet, allergies, disliked, max_prep_minutes, cuisines, leftovers, preferred_supermarket_id) VALUES");
out.push([
  "  ((SELECT id FROM users WHERE email = 'lina@example.com'), 4, 35, 7, 2, 'none', ARRAY['nuts']::text[], '{}'::text[], 90, ARRAY['Jordanian','Levantine']::text[], TRUE, (SELECT id FROM supermarkets WHERE name = 'Carrefour'))",
  "  ((SELECT id FROM users WHERE email = 'omar@example.com'), 2, 20, 7, 2, 'none', '{}'::text[], ARRAY['Mushrooms']::text[], 60, '{}'::text[], TRUE, (SELECT id FROM supermarkets WHERE name = 'Sameh Mall'))",
  "  ((SELECT id FROM users WHERE email = 'rana@example.com'), 3, 30, 7, 2, 'vegetarian', '{}'::text[], '{}'::text[], 60, '{}'::text[], FALSE, (SELECT id FROM supermarkets WHERE name = 'Safeway'))",
].join(',\n') + ';\n');

// what Lina already has at home (My kitchen)
const kitchen = [['rice_egyptian', 1500], ['lentils_red', 400], ['sunflower_oil', 900], ['onion', 500], ['garlic', 100]];
out.push('INSERT INTO kitchen_items (user_id, ingredient_id, quantity) VALUES');
out.push(kitchen.map(([k, qty]) => "  ((SELECT id FROM users WHERE email = 'lina@example.com'), (SELECT id FROM ingredients WHERE name = " + q(I[k][0]) + '), ' + qty + ')').join(',\n') + ';\n');

out.push("INSERT INTO activity_log (actor_id, action, details, created_at) VALUES");
out.push([
  "  ((SELECT id FROM users WHERE email = 'owner@alsalam.jo'), 'store.registered', 'Al-Salam Market (Irbid) registered and is waiting for approval', NOW() - INTERVAL '2 days')",
  "  ((SELECT id FROM users WHERE email = 'admin@eatease.jo'), 'store.approved', 'Approved Sameh Mall (Zarqa)', NOW() - INTERVAL '20 days')",
  "  ((SELECT id FROM users WHERE email = 'admin@eatease.jo'), 'recipe.created', 'Added recipe Sheikh al-mahshi', NOW() - INTERVAL '6 days')",
].join(',\n') + ';\n');

fs.writeFileSync(path.join(dir, '../db/schema.sql'), out.join('\n'));
console.log('db/schema.sql written:', users.length, 'users,', stores.length, 'stores,', keys.length, 'ingredients,', prodRows.length, 'products,', R.length, 'recipes');
