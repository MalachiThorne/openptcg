import { readFileSync } from 'node:fs'
import { root } from './settings.ts'
import type { CardSet, RawCard } from './types.ts'

/** Regulation marks allowed in the Standard format, from a file that the Go version reads too. A slip in it stops the start, because it would take thousands of cards out of Standard. */
const STANDARD_MARKS = ((name) => {
  let marks: unknown
  try { ({ marks } = JSON.parse(readFileSync(new URL(name, root), 'utf8'))) } catch (error) { throw new Error(`${name}: ${(error as Error).message}`) }
  if (Array.isArray(marks) && marks.length && marks.every((mark) => typeof mark === 'string' && /^[A-Z]$/.test(mark))) return marks as string[]
  throw new Error(`${name}: "marks" has to be a list of capital letters, such as ["H", "I"]`)
})('rules/standard.json')

/** Sets with their own card backs, sold for play at home. Their cards may not be used in tournaments, even when the same card is legal from another set. */
export const HOME_PLAY = new Set(['clv', 'clc', 'clb', 'mfb'])

const marked = (card: RawCard) => STANDARD_MARKS.includes(card.regulationMark ?? '')
const basicEnergy = (card: RawCard) => card.supertype === 'Energy' && (card.subtypes ?? []).includes('Basic') && !card.name.includes('Fairy')
/** "Boss's Orders (Ghetsis)" and "Boss's Orders" are one card: the name in brackets says who is in the picture. */
const trainerName = (card: RawCard) => ((card.subtypes ?? []).includes('Supporter') ? card.name.replace(/ \([^)]*\)$/, '') : card.name)
/** An older print may be played when the same card has been printed again: by name for Trainers and Energy, by full text for Pokémon. */
const sameCard = (card: RawCard) =>
  card.supertype === 'Pokémon' ? JSON.stringify([card.name, card.hp, card.abilities?.map((a) => [a.name, a.text]), card.attacks?.map((a) => [a.name, a.cost ?? [], a.damage ?? '', a.text ?? ''])]) : trainerName(card)

export type Format = { card: (card: RawCard) => boolean; set: (cards: RawCard[]) => boolean }
/** For Japanese cards: Japan has its own rotation, and our source does not say what it allows. */
export const unknownFormat = (): Format => ({ card: () => false, set: () => false })

/** The source data stopped following the Standard rotation in 2024, so it is worked out here instead. */
export function standardFormat(cards: Iterable<RawCard>): Format {
  const reprinted = new Set<string>()
  for (const card of cards) if (marked(card)) reprinted.add(sameCard(card))
  const legal = (card: RawCard) => marked(card) || basicEnergy(card) || reprinted.has(sameCard(card))
  return { card: legal, set: (members) => members.some(marked) || (members.length > 0 && members.every(legal)) }
}

export function withStandard(legalities: CardSet['legalities'], legal: boolean): CardSet['legalities'] {
  const { standard: _, ...others } = legalities
  return legal ? { ...others, standard: 'Legal' } : others
}
