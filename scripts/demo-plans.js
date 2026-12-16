// Generates realistic plan history for the demo shoppers (spread over the last 7 weeks) so the
// admin dashboard and saved-plans pages have data: npm run db:demo
import { pool, query } from '../src/db.js';
import { createPlan } from '../src/services/planService.js';

const shoppers = (await query("SELECT u.id, u.email, p.* FROM users u JOIN shopper_preferences p ON p.user_id = u.id WHERE u.role = 'shopper'")).rows;
const stores = (await query("SELECT id, name FROM supermarkets WHERE status = 'active' ORDER BY id")).rows;
let made = 0;
for (let week = 6; week >= 0; week--) {
  for (const s of shoppers) {
    if ((week + s.id) % 3 === 0 && week !== 0) continue;
    const store = week % 2 === 0 ? s.preferred_supermarket_id : stores[(week + s.id) % stores.length].id;
    const budget = Number(s.budget_jod) + ((week % 3) - 1) * 3;
    try {
      const plan = await createPlan(s.id, {
        supermarketId: store, budget, periodDays: 7, mealsPerDay: s.meals_per_day, householdSize: s.household_size,
        allergies: s.allergies, diet: s.diet, disliked: s.disliked, maxPrepMinutes: s.max_prep_minutes, cuisines: s.cuisines,
        leftovers: s.leftovers, seed: week * 100 + s.id, allowOverBudget: false,
      });
      const d = new Date(Date.now() - week * 7 * 86400000 - (s.id % 3) * 86400000);
      const name = 'Week of ' + d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      await query('UPDATE meal_plans SET created_at = $1, updated_at = $1, name = $2, status = $3 WHERE id = $4', [d, name, week > 1 ? 'archived' : 'active', plan.id]);
      await query("UPDATE activity_log SET created_at = $1, details = replace(details, $2, $3) WHERE id = (SELECT MAX(id) FROM activity_log WHERE action = 'plan.created' AND actor_id = $4)", [d, plan.name, name, s.id]);
      made++;
    } catch (err) {
      console.log('skip', s.email, 'week', week, '-', err.message);
    }
  }
}
console.log('Demo plans created:', made);
await pool.end();
