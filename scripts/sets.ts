import type { ShopRow } from './shops.ts'
import { numberInName, printedNumber } from './tcgplayer.ts'

/** What to do with sets that need a decision. Anything not named here is handled automatically. */

/** Our ID for a TCGdex set. Most need no entry: matching names are found, and new sets get TCGdex's ID without padding ("me07" becomes "me7"). */
export const OUR_ID: Record<string, string> = {
  hgss1: 'hgss1', hgss2: 'hgss2', hgss3: 'hgss3', hgss4: 'hgss4', fut2020: 'fut20', svp: 'svp', sve: 'sve', '30th-c': 'me55c', cel25cc: 'cel25c',
  mep: 'mep', mee: 'mee', mfb: 'mfb', '2023sv': 'mcd23', '2024sv': 'mcd24', miscp: 'miscp', 'ex5.5': 'ex5pt5',
}

export const ourId = (theirs: string) => OUR_ID[theirs] ?? theirs.replace(/(?<=[a-z])0+(?=\d)/, '').replaceAll('-', '')

/** TCGdex sets we leave out on purpose. */
export const SKIP_TCGDEX: Record<string, string> = {
  exu: 'the Unown are part of ex10 here, as in the original API',
  xya: 'the alternate prints are part of their own sets here, such as xy4-24a',
}

type SetPicture = 'symbol' | 'logo'
/** Scrydex sends a "no picture" logo for a set it lacks, so look at the picture before you use it. */
export const scrydexSet = (id: string): Record<SetPicture, string> => ({ symbol: `https://images.scrydex.com/pokemon/${id}-symbol/symbol`, logo: `https://images.scrydex.com/pokemon/${id}-logo/logo` })

/** Our name and series for new sets, where TCGdex's differ from the original API's style. `scrydex` names the pictures that TCGdex lacks and Scrydex has. */
export const SET_FACTS: Record<string, { name?: string; series?: string; tournament?: false; scrydex?: SetPicture[] }> = {
  mep: { name: 'Mega Evolution Black Star Promos', scrydex: ['logo'] },
  mee: { name: 'Mega Evolution Energies', scrydex: ['symbol', 'logo'] },
  mcd23: { series: 'Other', scrydex: ['symbol', 'logo'] },
  mcd24: { series: 'Other', scrydex: ['symbol', 'logo'] },
  mfb: { series: 'Other', tournament: false },
  miscp: { series: 'Other', tournament: false, scrydex: ['symbol', 'logo'] },
  ex5pt5: { series: 'EX' },
}

export const KIT_SERIES: Record<string, string> = { DP: 'Diamond & Pearl', HS: 'HeartGold & SoulSilver', BW: 'Black & White', XY: 'XY', SM: 'Sun & Moon' }

/** How many cards a set has, where TCGdex's own count is wrong. My First Battle has 34 cards: the other 14 of the 48 products are blue-bordered or repeated prints. */
export const OFFICIAL: Record<string, number> = { mfb: 34 }

/** Sets that TCGdex does not have, read from TCGplayer's product list. `number` says which card of the set a product is, or undefined for another set's. */
export type ShopSet = { id: string; group: number; name: string; series: string; code?: string; releaseDate: string; rarity?: string; cards: number; number: (row: ShopRow) => string | undefined }

/** One group holds all three decks. Trainers name their deck in brackets, and the rest were added deck by deck. */
const CLASSIC: Record<string, [from: number, to: number]> = { clv: [527883, 527926], clc: [527936, 527984], clb: [527985, 528203] }
/** Listed as CLB, but the Blastoise deck already has a 28 and only the Charizard deck lacks one. */
const SCOOP_UP = 528028
const classic = (deck: string) => (row: ShopRow) => {
  const listed = row.productId === SCOOP_UP ? 'clc' : /\((CL[VCB])\)/.exec(row.name)?.[1]?.toLowerCase() ?? Object.keys(CLASSIC).find((id) => row.productId >= CLASSIC[id]![0] && row.productId <= CLASSIC[id]![1])
  return listed === deck ? printedNumber(row) : undefined
}
/** Both halves of the kit are one group. Trainers name their half, and the Ninetales half was added second. The number is in the name. */
const kit2018 = (half: 'Sandslash' | 'Ninetales') => (row: ShopRow) => {
  const listed = /Alolan (Sandslash|Ninetales) Half-Deck/.exec(row.name)?.[1] ?? (row.productId >= 168225 ? 'Ninetales' : 'Sandslash')
  return listed === half ? numberInName(row) : undefined
}
/** The TCGplayer product of cards that TCGdex lacks in a kit it otherwise has, or has without a product. */
export const MISSING: Record<string, Record<string, number>> = {
  'tk-sm-l': { 2: 152817, 3: 152818, 6: 152820, 7: 152821, 8: 152822, 9: 152823, 10: 152824, 17: 152825, 20: 152826, 24: 152827, 26: 152828, 28: 152829 }, // Fighting Energy
  'tk-xy-n': { 23: 98020 },
  'tk-hs-g': { 20: 85997 },
}

export const SHOP_SETS: ShopSet[] = [
  { id: 'mcd26', group: 24938, name: "McDonald's Collection 2026", series: 'Other', code: 'M26', releaseDate: '2026/11/06', cards: 15, number: printedNumber },
  { id: 'clv', group: 23323, name: 'Trading Card Game Classic: Venusaur', series: 'Other', code: 'CLV', releaseDate: '2023/11/17', rarity: 'Classic Collection', cards: 34, number: classic('clv') },
  { id: 'clc', group: 23323, name: 'Trading Card Game Classic: Charizard', series: 'Other', code: 'CLC', releaseDate: '2023/11/17', rarity: 'Classic Collection', cards: 34, number: classic('clc') },
  { id: 'clb', group: 23323, name: 'Trading Card Game Classic: Blastoise', series: 'Other', code: 'CLB', releaseDate: '2023/11/17', rarity: 'Classic Collection', cards: 34, number: classic('clb') },
  { id: 'tksms', group: 2208, name: 'SM Trainer Kit Alolan Sandslash', series: 'Sun & Moon', releaseDate: '2018/04/06', cards: 30, number: kit2018('Sandslash') },
  { id: 'tksmn', group: 2208, name: 'SM Trainer Kit Alolan Ninetales', series: 'Sun & Moon', releaseDate: '2018/04/06', cards: 30, number: kit2018('Ninetales') },
]

/** TCGplayer groups that hold no new cards: other prints of cards that are listed under their own set. */
export const SKIP_TCGPLAYER = /jumbo|world championship decks|prize pack|deck exclusives|league & championship|professor program|battle academy|miscellaneous cards|countdown calendar|blister|southeast asia|alternate art promos|burger king|best of promos|first partner|holiday|trick or trade|kids wb|world collection/i
