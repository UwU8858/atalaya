// @ts-check
// The Compare view, part 1: the reputation line, and the "found a repository" card in the terminal list.
import { offerLabel, offerWhen, reputationLine } from '../compare-logic.js';

/** `S` is the state the parts of the Compare view share; `act` is what the other parts offer (filled in by compare.js). */
export function createList(host, S, L, act) {
  const { el, $ } = host;
  const offers = () => S.summary.offers;

  // -------------------------------------------------------------------------------------------------------------
  // Reputation: "[Established] ★ 1.2k · updated 2 weeks ago · MIT". The trust level is a word in a tinted pill (never
  // colour alone). Nothing is drawn for a candidate that has no reputation (an older plugin).

  function repRow(rep, extra = {}) {
    if (rep === null || rep === undefined) return null;
    const t = L();
    const w = t.rep;
    const now = Date.now();
    const line = reputationLine(rep, now, host.lang(), w);
    const facts = line.split(' · ').slice(0, -1).join(' · ');
    const hint = [rep.trustReason, rep.repo, rep.ownerType === null ? null : w.owner[rep.ownerType]].filter((x) => typeof x === 'string' && x !== '').join(' · ');
    return el(
      'span',
      { class: 'rep', 'aria-label': `${w.label}: ${line}${rep.installed ? `, ${w.installed}` : ''}`, title: hint === '' ? false : hint, ...extra },
      el('span', { class: `trust trust-${rep.trust}`, text: w.trust[rep.trust] }),
      rep.installed ? el('span', { class: 'trust trust-installed', text: w.installed }) : null,
      el('span', { class: 'rep-facts', text: facts }),
    );
  }

  // -------------------------------------------------------------------------------------------------------------
  // Offer card (in the terminal list)

  function installHelp() {
    const t = L();
    return el(
      'div',
      { class: 'ask-box' },
      el('p', { class: 'ask-title', text: t.noPluginTitle }),
      el('p', { class: 'note', text: t.noPluginText }),
      ...t.noPluginCmd.map((c) => el('code', { text: c })),
    );
  }

  function offerCard(offer) {
    const t = L();
    const item = el('li', { class: 'card offer' });
    const head = el('div', { class: 'row1' }, el('span', { class: 'name', text: offer.task.trim() !== '' ? offer.task : offer.project === '' ? offerLabel(offer, host.lang(), t) : offerWhen(offer, host.lang()) || offer.project }), el('span', { class: 'proj', text: offer.project }));
    item.append(head);
    if (offer.status === 'running') {
      const p = offer.progress;
      item.append(
        el('p', { class: 'line', text: t.running(p?.runsDone ?? 0, p?.runsTotal ?? offer.estimateRuns ?? 0) }),
        el('div', { class: 'acts' }, host.button(t.runningBtn, () => act.show(offer.id), { class: 'btn prim', k: `offer-follow-${offer.id}` })),
      );
      return item;
    }
    if (offer.status === 'done') {
      item.append(
        el('p', { class: 'line', text: t.seeResult }),
        el('div', { class: 'acts' }, host.button(t.seeResult, () => act.show(offer.id), { class: 'btn prim', k: `offer-see-${offer.id}` })),
      );
      return item;
    }
    const cost = offer.estimateUsd === null ? '' : ` ${t.cost(offer.estimateUsd)}`;
    const box = el(
      'div',
      { class: 'ask-box' },
      el('p', { class: 'ask-title' }, el('b', { text: t.offerFound(offer.candidates.length) }), ` ${t.offerSee}`, el('b', { class: 'est', text: cost })),
      el(
        'ul',
        { class: 'offer-cands' },
        ...offer.candidates.map((c) => el('li', {}, el('b', { class: 'cand-name', text: c.name }), repRow(c.reputation, { 'data-k': `rep-${offer.id}-${c.name}` }))),
      ),
    );
    item.append(el('div', { class: 'ask' }, box));
    if (offer.status === 'failed') box.append(el('p', { class: 'note bad', text: `${t.failedCard} ${offer.error ?? ''}`.trim() }));
    if (!S.summary.pluginFound) item.append(installHelp());
    else if (!S.summary.canRun) box.append(el('p', { class: 'note', text: t.viewOnly }));
    const blocked = !S.summary.pluginFound || !S.summary.canRun || S.summary.busyId !== null;
    item.append(
      el(
        'div',
        { class: 'acts' },
        host.button(offer.status === 'failed' ? t.retry : t.compare, () => act.confirmRun(offer), { class: 'btn prim', k: `offer-compare-${offer.id}`, disabled: blocked }),
        host.button(t.dismiss, () => dismiss(offer), { class: 'btn', k: `offer-dismiss-${offer.id}`, disabled: !S.summary.pluginFound || !S.summary.canRun }),
      ),
    );
    if (S.summary.busyId !== null && S.summary.busyId !== offer.id) item.append(el('p', { class: 'note', text: t.otherRunning }));
    return item;
  }

  function renderCards() {
    const box = $('offers');
    // Waiting, running and failed offers, and only the latest finished one (the rest are in the Compare view).
    const finished = offers().filter((o) => o.status === 'done').slice(0, 1);
    const list = [...offers().filter((o) => o.status !== 'done'), ...finished];
    box.replaceChildren(...(list.length === 0 ? [] : [el('ul', { class: 'cards offers-list' }, ...list.map(offerCard))]));
    box.hidden = list.length === 0;
  }


  async function dismiss(offer) {
    const result = await host.send(`/api/compare/${offer.id}/dismiss`, {});
    if (!result.ok) host.say(result.status === 0 ? L().sendFailed : (result.body.message ?? L().sendFailed));
  }

  return { repRow, installHelp, offerCard, renderCards, dismiss };
}
