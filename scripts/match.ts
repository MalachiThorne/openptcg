/** Decides which shop product each card of a set is. A wrong price is worse than none, so doubtful cards get no link. */
import { compare } from '../src/store.ts'
import type { RawCard } from '../src/types.ts'
import { nameKey, numberKey, type CmProduct, type TcgProduct } from './shops.ts'

/** The product numbers TCGdex suggests, by card ID. Used to choose between equally good products, never on their own. */
export type Hints = Map<string, number>

const groupBy = <T, K>(items: Iterable<T>, key: (item: T) => K) => {
  const out = new Map<K, T[]>()
  for (const item of items) { const k = key(item); const list = out.get(k); if (list) list.push(item); else out.set(k, [item]) }
  return out
}

/** TCGplayer lists the card number, so number and name must both agree. */
export function tcgplayerMatcher(products: TcgProduct[]) {
  const byKey = groupBy(products, (p) => `${p.number} ${p.name}`)
  const sizes = new Map([...groupBy(products, (p) => p.group)].map(([group, list]) => [group, new Set(list.map((p) => p.number)).size]))
  const groupOf = new Map(products.map((p) => [p.id, p.group]))
  return (cards: RawCard[], hints: Hints): Map<string, number> => {
    const found = new Map(cards.map((card) => [card.id, byKey.get(`${numberKey(card.number)} ${nameKey(card.name)}`) ?? []]))
    const hits = new Map<number, number>()
    for (const list of found.values()) for (const group of new Set(list.map((p) => p.group))) hits.set(group, (hits.get(group) ?? 0) + 1)
    const hinted = new Map<number, number>()
    for (const [id, list] of found) { const group = groupOf.get(hints.get(id) ?? 0); if (group && list.some((p) => p.group === group)) hinted.set(group, (hinted.get(group) ?? 0) + 1) }
    // A group belongs to this set when they share most of their cards. Two or three shared numbers are a coincidence.
    const shares = (group: number) => hits.get(group)! / Math.min(sizes.get(group)!, cards.length)
    const ranked = [...hits.keys()].filter((group) => shares(group) >= 0.5).sort((a, b) => (hinted.get(b) ?? 0) - (hinted.get(a) ?? 0) || hits.get(b)! - hits.get(a)! || a - b)
    const out = new Map<string, number>()
    for (const [id, list] of found) {
      const group = ranked.find((g) => list.some((p) => p.group === g))
      if (group === undefined) continue
      const here = list.filter((p) => p.group === group)
      const plain = here.filter((p) => p.plain)
      const choices = plain.length ? plain : here
      out.set(id, (choices.find((p) => p.id === hints.get(id)) ?? choices.sort((a, b) => a.id - b.id)[0]!).id)
    }
    return out
  }
}

/** Cardmarket does not list numbers, but it does list each card's abilities and attacks, so those must agree with the name. */
export function cardmarketMatcher(products: CmProduct[]) {
  const sizes = new Map([...groupBy(products, (p) => p.expansion)].map(([expansion, list]) => [expansion, list.length]))
  const byName = groupBy(products, (p) => p.name)
  const candidates = (card: RawCard, hint: number | undefined): CmProduct[] => {
    const own = [...(card.abilities ?? []), ...(card.attacks ?? []), ...(card.ancientTrait ? [card.ancientTrait] : [])].map((move) => nameKey(move.name))
    // Some listings leave the ★, δ or ◇ out of the name.
    const names = new Set([nameKey(card.name), nameKey(card.name.replace(/ [δ★◇]/g, ''))])
    const named = [...names].flatMap((name) => byName.get(name) ?? [])
    const shared = (moves: string[]) => moves.filter((move) => own.includes(move)).length
    return [...groupBy(named, (p) => p.expansion).values()].flatMap((here) => {
      const exact = here.filter(({ moves }) => moves.length === own.length && shared(moves) === own.length)
      if (exact.length) return exact
      const close = here.filter(({ moves }) => {
        if (moves.length === 0 || own.length === 0) return card.supertype !== 'Pokémon' || moves.length === own.length
        return shared(moves) >= Math.ceil(Math.max(own.length, moves.length) / 2)
      })
      // The newest sets are listed with other translations of the attacks. A name listed once that TCGdex also points at is still safe.
      return close.length ? close : here.length === 1 && here[0]!.id === hint ? here : []
    })
  }
  return (cards: RawCard[], hints: Hints): Map<string, number> => {
    const found = new Map(cards.map((card) => [card.id, candidates(card, hints.get(card.id))]))
    const votes = new Map<number, number>(), covered = new Map<number, number>()
    for (const [id, list] of found) {
      const hint = list.find((p) => p.id === hints.get(id))
      if (hint) votes.set(hint.expansion, (votes.get(hint.expansion) ?? 0) + 1)
      for (const expansion of new Set(list.map((p) => p.expansion))) covered.set(expansion, (covered.get(expansion) ?? 0) + 1)
    }
    let expansions = [...votes].filter(([, count]) => count >= Math.max(2, cards.length * 0.08)).sort((a, b) => b[1] - a[1]).map(([expansion]) => expansion)
    if (expansions.reduce((n, expansion) => n + covered.get(expansion)!, 0) < cards.length / 2) {
      // The hints point at the wrong set, so look for the expansion that holds these cards.
      const share = (expansion: number) => covered.get(expansion)! / sizes.get(expansion)!
      const fits = (e: number) => (covered.get(e)! >= cards.length * 0.8 && share(e) >= 0.6) || (cards.length >= 50 && covered.get(e)! >= cards.length * 0.95 && share(e) >= 0.3)
      expansions = [...covered.keys()].filter(fits).sort((a, b) => share(b) - share(a) || a - b).slice(0, 1)
    }
    const ordered = [...cards].sort((a, b) => compare(a.number, b.number))
    const choices = ordered.map((card) => {
      const list = found.get(card.id)!
      const expansion = expansions.find((e) => list.some((p) => p.expansion === e))
      return list.filter((p) => p.expansion === expansion).map((p) => p.id)
    })
    const rivals = groupBy(choices.keys(), (i) => choices[i]!.toSorted((a, b) => a - b).join())
    const chosen = new Map<number, number>()
    for (const [key, group] of rivals) if (key && group.length === 1 && choices[group[0]!]!.length === 1) chosen.set(group[0]!, choices[group[0]!]![0]!)

    // Versions of a card can share a name and attacks. Product numbers follow card order, so the cards on either side tell them apart.
    for (let pass = 0; pass < 3; pass++) {
      const taken = new Set(chosen.values()), claims = new Map<number, number[]>()
      for (const [i, list] of choices.entries()) {
        if (chosen.has(i)) continue
        const [before, after] = [-1, 1].map((way) => {
          for (let j = i + way; Math.abs(j - i) <= 8 && j >= 0 && j < ordered.length; j += way) if (chosen.has(j)) return { cards: Math.abs(j - i), id: chosen.get(j)! }
          return undefined
        })
        // Some sets count up in fives.
        const pace = before && after ? (after.id - before.id) / (before.cards + after.cards) : 1
        const step = pace >= 1 && pace <= 10 ? pace : 1
        const expected = [...(before ? [before.id + before.cards * step] : []), ...(after ? [after.id - after.cards * step] : [])]
        const near = list.filter((id) => !taken.has(id)).map((id) => ({ id, off: Math.min(...expected.map((e) => Math.abs(e - id))) })).sort((a, b) => a.off - b.off)
        if (near[0] && near[0].off <= 2 * step && (near[1]?.off ?? Infinity) >= near[0].off + 3 * step) claims.set(near[0].id, [...(claims.get(near[0].id) ?? []), i])
      }
      for (const [id, group] of claims) if (group.length === 1) chosen.set(group[0]!, id)
    }
    // Otherwise TCGdex's hint decides, unless it gives two cards the same product.
    const taken = new Set(chosen.values())
    const hinted = groupBy([...choices.keys()].filter((i) => !chosen.has(i) && choices[i]!.includes(hints.get(ordered[i]!.id) ?? 0)), (i) => hints.get(ordered[i]!.id)!)
    for (const [id, group] of hinted) if (group.length === 1 && !taken.has(id)) { chosen.set(group[0]!, id); taken.add(id) }
    // Whatever is left can only be paired when there is nothing left to choose.
    for (const group of rivals.values()) {
      const waiting = group.filter((i) => !chosen.has(i)), free = choices[group[0]!]!.filter((id) => !taken.has(id))
      if (waiting.length === 1 && free.length === 1) chosen.set(waiting[0]!, free[0]!)
    }
    return new Map([...chosen].map(([i, id]) => [ordered[i]!.id, id]))
  }
}
