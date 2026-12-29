import type { CardSet, RawCard } from './types.ts'

/**
 * Regulation marks allowed in the Standard format. This changes about once a year, usually in April.
 * G left on 2026-04-10: https://www.pokemon.com/us/news/2026-pokemon-tcg-standard-format-rotation-announcement
 */
const STANDARD_MARKS = ['H', 'I', 'J']

const marked = (card: RawCard) => STANDARD_MARKS.includes(card.regulationMark ?? '')
const basicEnergy = (card: RawCard) => card.supertype === 'Energy' && (card.subtypes ?? []).includes('Basic') && !card.name.includes('Fairy')
/** An older print may be played when the same card has been printed again: by name for Trainers and Energy, by full text for Pokémon. */
const sameCard = (card: RawCard) =>
  card.supertype === 'Pokémon' ? JSON.stringify([card.name, card.hp, card.abilities?.map((a) => [a.name, a.text]), card.attacks?.map((a) => [a.name, a.cost ?? [], a.damage ?? '', a.text ?? ''])]) : card.name

/** The source data stopped following the Standard rotation in 2024, so it is worked out here instead. */
export function standardFormat(cards: Iterable<RawCard>): { card: (card: RawCard) => boolean; set: (cards: RawCard[]) => boolean } {
  const reprinted = new Set<string>()
  for (const card of cards) if (marked(card)) reprinted.add(sameCard(card))
  const legal = (card: RawCard) => marked(card) || basicEnergy(card) || reprinted.has(sameCard(card))
  return { card: legal, set: (members) => members.some(marked) || (members.length > 0 && members.every(legal)) }
}

export function withStandard(legalities: CardSet['legalities'], legal: boolean): CardSet['legalities'] {
  const { standard: _, ...others } = legalities
  return legal ? { ...others, standard: 'Legal' } : others
}
