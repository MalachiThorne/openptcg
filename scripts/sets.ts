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

/** Our name and series for new sets, where TCGdex's differ from the original API's style. */
export const SET_FACTS: Record<string, { name?: string; series?: string; tournament?: false }> = {
  mep: { name: 'Mega Evolution Black Star Promos' },
  mee: { name: 'Mega Evolution Energies' },
  mcd23: { series: 'Other' },
  mcd24: { series: 'Other' },
  mfb: { series: 'Other', tournament: false },
  miscp: { series: 'Other', tournament: false },
  ex5pt5: { series: 'EX' },
}

export const KIT_SERIES: Record<string, string> = { DP: 'Diamond & Pearl', HS: 'HeartGold & SoulSilver', BW: 'Black & White', XY: 'XY', SM: 'Sun & Moon' }

/** TCGplayer groups that hold no new cards: other prints of cards that are listed under their own set. */
export const SKIP_TCGPLAYER = /jumbo|world championship decks|prize pack|deck exclusives|league & championship|professor program|battle academy|miscellaneous cards|countdown calendar|blister|southeast asia|alternate art promos|burger king|best of promos|first partner|holiday|trick or trade|kids wb|world collection/i
