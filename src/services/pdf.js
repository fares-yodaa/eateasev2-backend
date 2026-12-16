import PDFDocument from 'pdfkit';

const jd = (n) => 'JD ' + Number(n).toFixed(2);
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Streams a printable shopping list + meal overview for a plan.
export function streamPlanPdf(plan, res) {
  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="eatease-plan-' + plan.id + '.pdf"');
  doc.pipe(res);

  doc.font('Helvetica-Bold').fontSize(22).text('EatEase');
  doc.font('Helvetica').fontSize(11).fillColor('#555').text(plan.name + '  ·  ' + plan.supermarket.name + ' ' + (plan.supermarket.branch || '') + '  ·  ' + plan.householdSize + ' people');
  doc.moveDown(0.5).fillColor('#111').font('Helvetica-Bold').fontSize(14).text('Total ' + jd(plan.total) + ' of ' + jd(plan.budget) + ' budget');
  doc.moveDown();

  doc.font('Helvetica-Bold').fontSize(13).text('Shopping list');
  doc.moveDown(0.3);
  let cat = null;
  for (const it of plan.shoppingList) {
    if (it.category !== cat) {
      cat = it.category;
      doc.moveDown(0.4).font('Helvetica-Bold').fontSize(10).fillColor('#666').text(cat.toUpperCase());
    }
    const y = doc.y;
    doc.font('Helvetica').fontSize(11).fillColor('#111');
    doc.rect(48, y + 2, 9, 9).stroke();
    doc.text(it.packs + ' x ' + it.productName, 64, y, { width: 360 });
    doc.text(jd(it.lineCost), 440, y, { width: 100, align: 'right' });
  }
  doc.moveDown(1);
  doc.x = 48;
  doc.font('Helvetica-Bold').fontSize(13).fillColor('#111').text('Meals');
  for (let d = 0; d < plan.periodDays; d++) {
    const meals = plan.meals.filter((m) => m.day === d);
    doc.moveDown(0.3).font('Helvetica-Bold').fontSize(11).text(DAYS[d % 7] + (d >= 7 ? ' (week 2)' : ''));
    for (const m of meals) doc.font('Helvetica').fontSize(10).text('  ' + m.slot + ': ' + m.title + (m.isLeftover ? ' (leftovers)' : '  ·  ' + jd(m.cost)));
  }
  doc.end();
}
