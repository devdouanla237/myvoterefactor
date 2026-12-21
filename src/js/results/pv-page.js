import { ResultsService } from './ResultsService.js';
import { MinutesExporter } from './MinutesExporter.js';
import { escapeHtml as esc, formatDate, TYPE_LABELS, readSessionId } from './format.js';
import { keepSessionInLinks } from '../shared/sessionId.js';

/** Page « Procès-verbal » : un PV par scrutin, désigné par ?session=XXXXXXXX. */
export class PvPage {
  constructor({ doc = document, win = window, service = new ResultsService(), exporter = new MinutesExporter() } = {}) {
    Object.assign(this, { doc, win, service, exporter });
    this.sessionId = readSessionId(win.location.search);
  }

  $(id) { return this.doc.getElementById(id); }
  text(id, value) { const el = this.$(id); if (el) el.textContent = value; }

  async init() {
    this.$('verifyButton')?.addEventListener('click', () => this.verify());
    this.$('printButton')?.addEventListener('click', () => this.win.print());
    this.$('downloadButton')?.addEventListener('click', () => this.download());
    console.log('[PV Results] URL :', this.win.location.href);
    console.log('[PV Results] Session ID récupéré :', this.sessionId);
    this.patchLinks();
    return this.load();
  }

  patchLinks() {
    keepSessionInLinks(this.doc, this.sessionId);
  }

  async load() {
    console.log('[PV Results] Récupération des données...');
    try {
      const info = await this.service.inspect(this.sessionId);
      const e = info.election;
      this.text('electionTitle', e.title);
      this.text('sessionId', e.sessionId);
      this.text('electionType', TYPE_LABELS[e.type] || e.type);
      this.text('closingDate', formatDate(e.endsAt));
      this.text('electionDescription', e.description || 'Aucune description disponible.');
      this.text('electionStatus', e.closed ? 'Clôturé' : 'En cours');
      this.text('ballotCount', info.ledgerLength);
    } catch (error) { this.showError(error); return null; }
    const report = await this.service.loadSaved(this.sessionId).catch(() => null)
      ?? await this.service.compute(this.sessionId).catch(() => null);
    console.log('[PV Results] Données récupérées :', report);
    if (report) this.renderResults(report);
    return report;
  }

  renderResults({ results: r }) {
    const rows = r.choices.map(c => `<tr><td>${esc(c.label)}</td><td>${r.totals[c.id] || 0}</td><td>${r.percentages[c.id] || 0}%</td></tr>`).join('');
    this.$('resultsContainer').innerHTML = `<div class="table-container"><table class="results-table"><thead><tr><th>Choix</th><th>Voix</th><th>Pourcentage</th></tr></thead><tbody>${rows}</tbody></table></div><p>Exprimés : ${r.expressed} · Abstentions : ${r.abstentions} · Participation : ${r.turnout === null ? 'N/D' : `${r.turnout}%`}</p>`;
  }

  async verify() {
    const button = this.$('verifyButton');
    button.disabled = true; button.textContent = 'Vérification...';
    try {
      const { audit, ledgerLength } = await this.service.inspect(this.sessionId);
      this.text('ballotCount', ledgerLength);
      this.text('integrityStatus', audit.valid ? 'Valide' : 'Anomalie');
      this.text('integrityMessage', audit.valid ? 'Chaîne cohérente' : 'Anomalie détectée');
      this.text('integrityDetails', audit.valid ? `La chaîne de ${audit.length} bloc(s) a passé le contrôle d'intégrité.` : `Bloc ${audit.invalidIndex} : ${audit.reason}`);
      const badge = this.$('integrityBadge');
      badge.textContent = audit.valid ? 'Vérifiée' : 'Échec';
      badge.className = `status-badge ${audit.valid ? 'success' : 'danger'}`;
    } catch (error) { this.showError(error); }
    finally { button.disabled = false; button.textContent = "Vérifier l'intégrité"; }
  }

  async download() {
    try {
      const { pv } = await this.service.buildMinutes(this.sessionId);
      this.exporter.downloadHTML(pv);
    } catch (error) { this.showError(error); }
  }

  showError(error) {
    this.text('integrityMessage', 'Registre ou scrutin indisponible');
    this.text('integrityDetails', error?.message || 'Erreur inconnue.');
    this.text('integrityStatus', 'Indisponible');
  }
}

if (typeof document !== 'undefined' && document.getElementById('verifyButton')) new PvPage().init();
