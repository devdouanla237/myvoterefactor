import { escapeHtml } from './format.js';

/** Graphiques SVG natifs : aucune dépendance externe. */
export class ChartRenderer {
  static palette = ['#2563eb', '#0d9488', '#7c3aed', '#ea580c', '#db2777', '#65a30d'];

  static rows(result) {
    return result.choices.map((c, i) => ({ label: c.label, value: result.totals[c.id] || 0, color: this.palette[i % this.palette.length] }));
  }

  static pie(container, result) {
    if (!container) return;
    const rows = this.rows(result);
    rows.push({ label: 'Abstention', value: result.abstentions, color: '#9ca3af' });
    const total = rows.reduce((s, x) => s + x.value, 0);
    if (!total) { container.innerHTML = '<p class="chart-empty">Aucune voix à représenter.</p>'; return; }
    const point = a => [110 + 85 * Math.cos(a), 110 + 85 * Math.sin(a)];
    const slices = rows.filter(x => x.value > 0);
    let angle = -Math.PI / 2;
    const paths = slices.map(x => {
      if (slices.length === 1) return `<circle cx="110" cy="110" r="85" fill="${x.color}" aria-label="${escapeHtml(x.label)} : ${x.value}"/>`;
      const next = angle + x.value / total * Math.PI * 2;
      const [x1, y1] = point(angle), [x2, y2] = point(next);
      const d = `M 110 110 L ${x1} ${y1} A 85 85 0 ${next - angle > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z`;
      angle = next;
      return `<path d="${d}" fill="${x.color}" aria-label="${escapeHtml(x.label)} : ${x.value}"/>`;
    }).join('');
    const legend = rows.map(x => `<li><i style="background:${x.color}"></i><span>${escapeHtml(x.label)}</span><b>${x.value}</b></li>`).join('');
    container.innerHTML = `<div class="chart-layout"><svg viewBox="0 0 220 220" role="img" aria-label="Répartition des votes">${paths}</svg><ul class="chart-legend">${legend}</ul></div>`;
  }

  static bars(container, result) {
    if (!container) return;
    const rows = this.rows(result);
    const max = Math.max(1, ...rows.map(x => x.value));
    container.innerHTML = `<div class="bar-chart">${rows.map(x => `<div class="bar-row"><span>${escapeHtml(x.label)}</span><div class="bar-track"><i style="width:${x.value / max * 100}%;background:${x.color}"></i></div><b>${x.value}</b></div>`).join('')}</div>`;
  }
}
