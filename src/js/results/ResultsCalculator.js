/** Calcule les indicateurs d'UN scrutin pour les trois modes : single, multiple, weighted. */
export class ResultsCalculator {
  calculate(ballots, election, registeredVoters) {
    if (!Array.isArray(ballots) || !election || !Array.isArray(election.choices)) throw new TypeError('Données de calcul incomplètes.');
    const type = election.type || 'single';
    if (!['single', 'multiple', 'weighted'].includes(type)) throw new Error(`Type de scrutin inconnu : ${type}`);
    const choices = election.choices.map(c => ({ id: String(c.id ?? c.choiceId ?? c.label), label: String(c.label ?? c.name ?? c.id) }));
    const allowed = new Set(choices.map(c => c.id));
    const totals = Object.fromEntries(choices.map(c => [c.id, 0]));
    let expressed = 0, abstentions = 0, validBallots = 0;
    for (const ballot of ballots) {
      const selected = [...new Set((ballot.choices || []).map(String))];
      const weight = type === 'weighted' ? Number(ballot.weight ?? election.weighting?.defaultWeight ?? 1) : 1;
      if (!Number.isFinite(weight) || weight <= 0) continue;
      if (selected.some(id => !allowed.has(id))) continue;
      if (type !== 'multiple' && selected.length > 1) continue;
      if (type === 'multiple' && election.maxChoices && selected.length > election.maxChoices) continue;
      validBallots++;
      if (!selected.length) { abstentions++; continue; }
      expressed++;
      for (const id of selected) totals[id] += weight;
    }
    // Pourcentage = part des voix attribuées (pour le vote multiple : part des cases cochées).
    const votes = Object.values(totals).reduce((sum, n) => sum + n, 0);
    const percentages = Object.fromEntries(Object.entries(totals).map(([id, n]) => [id, votes ? Number((n / votes * 100).toFixed(2)) : 0]));
    const registered = Math.max(0, Number(registeredVoters) || 0);
    return {
      sessionId: election.sessionId ?? null,
      type, totals, percentages, abstentions, expressed, validBallots,
      invalidBallots: ballots.length - validBallots, votes, registeredVoters: registered,
      turnout: registered ? Number((validBallots / registered * 100).toFixed(2)) : null,
      abstentionRate: registered ? Number((abstentions / registered * 100).toFixed(2)) : null,
      choices, computedAt: new Date().toISOString()
    };
  }
}
