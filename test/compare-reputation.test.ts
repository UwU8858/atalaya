// The reputation of a repository (stars, last push, licence, trust) comes from another program's files, so every part is
// checked against limits; a value that does not fit is dropped, and an offer without any of it (older plugin) is fine.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDemoCompare } from '../src/compare/demo.ts';
import { readOffers, readResult } from '../src/compare/store.ts';
import type { OfferView } from '../src/shared/compare.ts';
import { at, ID, makeData, offerRecord } from './helpers/compare.ts';

const base = { name: 'helper-skill', kind: 'skill', source: 'example-org', url: 'https://github.com/example-org/helper-skill', risk: 'none', score: 0 };

function candidateOf(extra: Record<string, unknown>): NonNullable<OfferView['candidates'][number]['reputation']> | null {
  const data = makeData({ offers: [offerRecord(ID, 'pending', { candidates: [{ ...base, ...extra }] })] });
  return at(at(readOffers(data.dir).offers, 0).candidates, 0).reputation;
}

describe('reputation fields of a candidate', () => {
  it('reads the whole set (plugin 0.4)', () => {
    const rep = candidateOf({ stars: 1234, pushed_at: '2026-12-01T10:00:00Z', license: 'MIT', owner_type: 'Organization', trust: 'established', trust_reason: '1234 stars, pushed this month', repo: 'example-org/helper-skill', installed: false });
    assert.deepEqual(rep, { stars: 1234, pushedMs: Date.parse('2026-12-01T10:00:00Z'), license: 'MIT', ownerType: 'Organization', trust: 'established', trustReason: '1234 stars, pushed this month', repo: 'example-org/helper-skill', installed: false });
  });

  it('an older offer without any of it has no reputation, and nothing else changes', () => {
    const data = makeData();
    const offer = at(readOffers(data.dir).offers, 0);
    assert.equal(at(offer.candidates, 0).reputation, null);
    assert.equal(offer.minTrust, null);
  });

  it('stars must be a whole number from 0 to 10 million', () => {
    for (const bad of [-1, 1.5, 1e12, 10_000_001, '12', true, null, Number.NaN, {}]) assert.equal(candidateOf({ stars: bad })?.stars, null, JSON.stringify(bad));
    assert.equal(candidateOf({ stars: 0 })?.stars, 0);
    assert.equal(candidateOf({ stars: 10_000_000 })?.stars, 10_000_000);
  });

  it('the push date must be a real date between 2008 and 2100', () => {
    for (const bad of ['yesterday', '1999-01-01T00:00:00Z', '2200-01-01T00:00:00Z', 'x'.repeat(500), 12345, null]) assert.equal(candidateOf({ pushed_at: bad })?.pushedMs, null, String(bad));
    assert.equal(candidateOf({ pushed_at: '2026-12-01' })?.pushedMs, Date.parse('2026-12-01'));
  });

  it('the licence must look like an SPDX id; "no assertion" is no licence', () => {
    for (const bad of ['NOASSERTION', 'none', '<script>alert(1)</script>', 'MIT'.repeat(40), '', 7, ['MIT']]) assert.equal(candidateOf({ license: bad })?.license, null, JSON.stringify(bad));
    assert.equal(candidateOf({ license: 'Apache-2.0' })?.license, 'Apache-2.0');
    assert.equal(candidateOf({ license: 'MIT OR Apache-2.0' })?.license, 'MIT OR Apache-2.0');
  });

  it('trust is one of the five levels, otherwise unknown', () => {
    for (const level of ['official', 'established', 'emerging', 'unknown', 'stale']) assert.equal(candidateOf({ trust: level })?.trust, level);
    for (const bad of ['great', '', 3, null, 'OFFICIAL']) assert.equal(candidateOf({ trust: bad })?.trust, 'unknown', JSON.stringify(bad));
    assert.equal(candidateOf({ stars: 5 })?.trust, 'unknown', 'a missing level is unknown, not an error');
  });

  it('the owner type, the repository and "installed" are strict', () => {
    assert.equal(candidateOf({ owner_type: 'Bot' })?.ownerType, null);
    assert.equal(candidateOf({ owner_type: 'User' })?.ownerType, 'User');
    for (const bad of ['../etc', 'a/b/c', 'one', 'a/..', '/x', 'x/', 5, 'a b/c']) assert.equal(candidateOf({ repo: bad })?.repo, null, JSON.stringify(bad));
    assert.equal(candidateOf({ installed: 'true' })?.installed, false);
    assert.equal(candidateOf({ installed: true })?.installed, true);
  });

  it('the reason is cleaned and cut, and carries no markup of its own', () => {
    const reason = candidateOf({ trust_reason: 'a'.repeat(400) })?.trustReason ?? '';
    assert.ok(reason.length <= 160);
    assert.equal(candidateOf({ trust_reason: 'ok\u0000‮ text' })?.trustReason.includes('\u0000'), false);
    assert.equal(candidateOf({ trust_reason: 42 })?.trustReason, '');
  });
});

describe('reputation of excluded candidates, the minimum and the results', () => {
  it('excluded items keep their reason, trust and stars; the offer keeps min_trust', () => {
    const data = makeData({ offers: [offerRecord(ID, 'pending', { min_trust: 'emerging', excluded: [{ name: 'tiny', stars: 3, trust: 'unknown', reason: 'trust is unknown (3 stars); the minimum to offer is emerging.' }, { name: 'odd', trust: 'bogus', stars: -4, reason: 'x' }] })] });
    const offer = at(readOffers(data.dir).offers, 0);
    assert.equal(offer.minTrust, 'emerging');
    assert.deepEqual(at(offer.excluded, 0), { name: 'tiny', risk: '', reason: 'trust is unknown (3 stars); the minimum to offer is emerging.', trust: 'unknown', stars: 3 });
    assert.equal(at(offer.excluded, 1).trust, null);
    assert.equal(at(offer.excluded, 1).stars, null);
  });

  it('an unknown min_trust is ignored', () => {
    const data = makeData({ offers: [offerRecord(ID, 'pending', { min_trust: 'whatever' })] });
    assert.equal(at(readOffers(data.dir).offers, 0).minTrust, null);
  });

  it('the result columns carry the reputation of their option, and Claude alone none', () => {
    const data = makeData({ offers: [offerRecord(ID, 'done', { candidates: [{ ...base, stars: 900, trust: 'established', pushed_at: '2026-12-01T00:00:00Z', license: 'MIT' }] })] });
    const result = readResult(data.dir, ID);
    assert.ok(!('error' in result));
    const alone = at(result.arms.filter((x) => x.kind === 'baseline'), 0);
    const skill = at(result.arms.filter((x) => x.name === 'helper-skill'), 0);
    assert.equal(alone.reputation, null);
    assert.equal(skill.reputation?.stars, 900);
    assert.equal(skill.reputation.trust, 'established');
  });
});

describe('the demo shows the reputation', () => {
  it('every option of every demo offer has one, with several trust levels, and the results columns carry it', () => {
    const demo = createDemoCompare({ stepMs: 2 });
    try {
      const offers = readOffers(demo.dataDir).offers;
      const candidates = offers.flatMap((o) => o.candidates);
      assert.ok(candidates.length >= 6);
      for (const c of candidates) assert.ok(c.reputation !== null && c.reputation.stars !== null, c.name);
      const levels = new Set(candidates.map((c) => c.reputation?.trust));
      assert.ok(levels.size >= 4, [...levels].join());
      assert.ok(candidates.some((c) => c.reputation?.installed === true));
      assert.ok(offers.some((o) => o.minTrust === 'emerging' && o.excluded.some((e) => e.trust === 'unknown')));
      const done = offers.find((o) => o.status === 'done' && o.taskKind === 'design');
      const result = readResult(demo.dataDir, done?.id ?? '');
      assert.ok(!('error' in result));
      assert.ok(result.arms.filter((a) => a.kind !== 'baseline').every((a) => a.reputation !== null));
    } finally {
      demo.close();
    }
  });
});
