import { ResultsService, ResultsError } from './ResultsService.js';
import { MinutesExporter } from './MinutesExporter.js';
import { ChartRenderer } from './ChartRenderer.js';
import { escapeHtml as esc, TYPE_LABELS, readSessionId } from './format.js';

/** Page « Résultats » : affiche le dépouillement d'UN scrutin, désigné par ?session=XXXXXXXX. */
export class ResultsPage {
  constructor({ doc = document, win = window, service = new ResultsService(), exporter = new MinutesExporter() } = {}) {
    Object.assign(this, { doc, win, service, exporter });
    this.sessionId = readSessionId(win.location.search);
    this.emptyErrors = this.$('errorsContainer')?.innerHTML ?? '';
  }

  $(id) { return this.doc.getElementById(id); }
  text(id, value) { const el = this.$(id); if (el) el.textContent = value; }
  badge(id, state, label) { const el = this.$(id); if (el) { el.className = `status-pill ${state}`; el.textContent = label; } }

  init() {
    this.$('refreshButton')?.addEventListener('click', () => this.refresh());
    this.$('exportButton')?.addEventListener('click', () => this.export());
    this.patchLinks();
    return this.refresh();
  }

  /** Les liens vers les autres pages Results gardent la session courante. */
  patchLinks() {
    if (!this.sessionId) return;
    this.doc.querySelectorAll('a[href$="pv.html"], a[href$="results.html"]').forEach(a => {
      const base = a.getAttribute('href').split('?')[0];
      a.setAttribute('href', `${base}?session=${encodeURIComponent(this.sessionId)}`);
    });
  }

  async refresh() {
    this.text('resultState', 'Calcul en cours…');
    let report = null, failure = null;
    try { report = await this.service.compute(this.sessionId); } catch (e) { failure = e; }
    if (report) { this.render(report); return report; }
    try {
      const info = await this.service.inspect(this.sessionId);
      this.renderElection(info.election);
      this.renderChain(info.audit);
      this.text('totalBallots', info.ledgerLength);
    } catch (e) { failure = e; }
    this.renderFailure(failure);
    return null;
  }

  renderElection(e) {
    this.text('electionTitle', e.title);
    this.text('electionDescription', e.description || 'Aucune description.');
    this.text('sessionId', e.sessionId);
    this.text('electionType', TYPE_LABELS[e.type] || e.type);
  }

  renderChain(audit) {
    this.text('chainStatus', audit.valid ? `Chaîne valide — ${audit.length} bloc(s).` : `Chaîne invalide au bloc ${audit.invalidIndex} : ${audit.reason}`);
    this.badge('chainBadge', audit.valid ? 'success' : 'danger', audit.valid ? 'Valide' : 'Invalide');
  }

  render({ election, results: r, audit, consensus, failures, ledgerLength }) {
    this.renderElection(election);
    this.renderChain(audit);
    this.text('totalBallots', ledgerLength);
    this.text('validVotes', r.validBallots);
    this.text('invalidVotes', r.invalidBallots + failures.length);
    this.text('participationRate', r.turnout === null ? 'N/D' : `${r.turnout}%`);
    this.text('resultState', audit.valid ? 'Résultats certifiés' : 'Registre altéré : non certifié');
    const ranked = r.choices.map(c => ({ ...c, votes: r.totals[c.id] || 0, pct: r.percentages[c.id] || 0 })).sort((a, b) => b.votes - a.votes);
    this.$('resultsTableBody').innerHTML = ranked.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(c.label)}</td><td>${c.votes}</td><td>${c.pct}%</td><td><div class="progress-track"><div class="progress-fill" style="width:${c.pct}%"></div></div></td></tr>`).join('');
    ChartRenderer.pie(this.$('pieChart'), r);
    ChartRenderer.bars(this.$('barChart'), r);
    this.text('hashStatus', consensus.resultHash);
    this.badge('hashBadge', 'success', 'Calculée');
    this.renderConsensus(consensus);
    this.renderErrors(failures);
  }

  renderConsensus(c) {
    if (!c.checked) { this.text('consensusStatus', 'Aucun autre participant n’a transmis son empreinte.'); this.badge('consensusBadge', 'pending', 'En attente'); return; }
    this.text('consensusStatus', `${c.matching} nœud(s) concordant(s) sur ${c.checked} vérifié(s).`);
    this.badge('consensusBadge', c.consistent ? 'success' : 'danger', c.consistent ? 'Concordant' : 'Divergence');
  }

  renderErrors(failures) {
    const box = this.$('errorsContainer');
    if (!box) return;
    box.innerHTML = failures.length
      ? `<ul>${failures.map(f => `<li>Bloc ${f.index} : ${esc(f.reason)}</li>`).join('')}</ul>`
      : this.emptyErrors;
  }

  renderFailure(error) {
    const message = error?.message || 'Erreur inconnue.';
    this.text('resultState', error instanceof ResultsError && error.code === 'ELECTION_OPEN' ? 'Scrutin en cours' : 'Indisponible');
    const box = this.$('errorsContainer');
    if (box) box.innerHTML = `<div class="empty-state" role="alert"><strong>${esc(message)}</strong></div>`;
    this.$('resultsTableBody') && (this.$('resultsTableBody').innerHTML = '<tr><td colspan="5" class="empty-cell">Aucun résultat disponible.</td></tr>');
  }

  async export() {
    try {
      const { pv } = await this.service.buildMinutes(this.sessionId);
      this.exporter.downloadJSON(pv);
    } catch (e) { this.renderFailure(e); }
  }
}

if (typeof document !== 'undefined' && document.getElementById('resultsTableBody')) new ResultsPage().init();
