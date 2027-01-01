import type { PriceLink } from '../src/types.ts'
import type { DexCard, DexSet } from './tcgdex.ts'

/** Finds a card's product numbers on the two price sites. */
export function link(card: DexCard, set: DexSet): PriceLink {
  const variants = Array.isArray(card.variants) ? card.variants : []
  // Special prints (stamps, jumbo, patterned foils) are separate products; the plain one comes first.
  const plain = variants.filter((v) => !v.stamp && !v.foil && (!v.size || v.size === 'standard'))
  const pick = (shop: 'tcgplayer' | 'cardmarket') =>
    [...plain, ...variants].map((v) => v.thirdParty?.[shop]).find((id) => typeof id === 'number') ?? card.thirdParty?.[shop]
  const result: PriceLink = { img: `${set.serie}/${set.id}/${card.number}` }
  const tp = pick('tcgplayer'), cm = pick('cardmarket')
  if (typeof tp === 'number') result.tp = tp
  if (typeof cm === 'number') result.cm = cm
  // Older files say { normal: true, reverse: true } instead of giving a list.
  if (Array.isArray(card.variants) ? variants.some((v) => v.type === 'reverse') : card.variants?.reverse) result.reverse = 1
  return result
}
