// Third-party recipe API client.
// Primary: TheMealDB (free, key "1" for development). Optional: Spoonacular when SPOONACULAR_API_KEY is set.
// Every call has a timeout and a small in-memory cache; callers get { source, meals } and fall back to
// the local recipe catalogue when the API is down, so the UI never breaks because of the third party.
import { config } from '../config.js';
import { query } from '../db.js';

const cache = new Map();
const TTL = 10 * 60 * 1000;

async function getJson(url, timeoutMs = 6000) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error('Upstream responded ' + res.status);
  const data = await res.json();
  cache.set(url, { at: Date.now(), data });
  return data;
}

const MEALDB = () => 'https://www.themealdb.com/api/json/v1/' + config.mealDbKey;

export function normaliseMealDb(m) {
  const ingredients = [];
  for (let i = 1; i <= 20; i++) {
    const name = (m['strIngredient' + i] || '').trim();
    if (name) ingredients.push({ name, measure: (m['strMeasure' + i] || '').trim() });
  }
  return {
    externalId: m.idMeal,
    title: m.strMeal,
    category: m.strCategory || null,
    area: m.strArea || null,
    imageUrl: m.strMealThumb || null,
    instructions: (m.strInstructions || '').split(/\r?\n+/).map((s) => s.trim()).filter((s) => s.length > 2),
    youtube: m.strYoutube || null,
    ingredients,
    source: 'themealdb',
  };
}

async function localFallback(q) {
  const { rows } = await query(
    "SELECT id, title, cuisine, description, image_url FROM recipes WHERE is_published AND title ILIKE $1 ORDER BY title LIMIT 12",
    ['%' + (q || '') + '%']
  );
  return rows.map((r) => ({ externalId: null, localId: r.id, title: r.title, area: r.cuisine, category: null, imageUrl: r.image_url, instructions: [], ingredients: [], source: 'eatease' }));
}

export async function searchMeals(q) {
  try {
    if (config.spoonacularKey) {
      const data = await getJson('https://api.spoonacular.com/recipes/complexSearch?number=12&addRecipeInformation=true&query=' + encodeURIComponent(q) + '&apiKey=' + config.spoonacularKey);
      return { source: 'spoonacular', meals: (data.results || []).map((r) => ({ externalId: String(r.id), title: r.title, imageUrl: r.image, area: (r.cuisines || [])[0] || null, category: (r.dishTypes || [])[0] || null, instructions: [], ingredients: [], source: 'spoonacular' })) };
    }
    const data = await getJson(MEALDB() + '/search.php?s=' + encodeURIComponent(q));
    return { source: 'themealdb', meals: (data.meals || []).slice(0, 12).map(normaliseMealDb) };
  } catch (err) {
    return { source: 'eatease', fallback: true, reason: err.message, meals: await localFallback(q) };
  }
}

export async function lookupMeal(id) {
  const data = await getJson(MEALDB() + '/lookup.php?i=' + encodeURIComponent(id));
  const m = (data.meals || [])[0];
  return m ? normaliseMealDb(m) : null;
}

export async function randomMeals(n = 6) {
  try {
    const results = await Promise.all(Array.from({ length: n }, () => fetch(MEALDB() + '/random.php', { signal: AbortSignal.timeout(6000) }).then((r) => r.json())));
    const seen = new Set();
    const meals = results.map((d) => d.meals && d.meals[0]).filter(Boolean).map(normaliseMealDb).filter((m) => !seen.has(m.externalId) && seen.add(m.externalId));
    return { source: 'themealdb', meals };
  } catch (err) {
    return { source: 'eatease', fallback: true, reason: err.message, meals: await localFallback('') };
  }
}
