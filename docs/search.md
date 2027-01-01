# Search cards

Send filters in the `q` parameter on `GET /v2/cards`. Each filter names a
field on the returned card. URL-encode the parameter value so characters
such as spaces and quotes reach the server intact.

```sh
curl --get 'http://localhost:3000/v2/cards' --data-urlencode 'q=name:pikachu'
```

## Match text and ranges

| Filter | Example `q` value | What it matches |
| --- | --- | --- |
| Word | `name:pikachu` | The word **Pikachu** in a card name. Text matching ignores case and accents. |
| Phrase | `name:"mr. mime"` | The consecutive words **Mr. Mime**. Use double quotes when the search value contains spaces. |
| Wildcard | `name:charm*` | A name or word beginning with `charm`. The `*` matches zero or more characters. |
| Single-character wildcard | `name:pikach?` | A name or word beginning with `pikach` and ending with exactly one more character. |
| Exact field value | `!name:pikachu` | A complete name of **Pikachu**, excluding names that include additional words. |
| Inclusive range | `hp:[60 TO 120]` | HP from 60 through 120, including both endpoints. |
| Exclusive range | `hp:{60 TO 120}` | HP strictly between 60 and 120. |
| Open-ended range | `hp:[120 TO *]` | HP of 120 or higher. |
| Comparison | `hp:>=120` | The same. `>`, `<` and `<=` work too. |
| Date range | `set.releaseDate:[2020 TO 2021/06/30]` | Sets from the start of 2020 through June 30, 2021. Write a year, `2020/08` or `2020/08/14`. |
| Date and time | `set.updatedAt:["2020/08/14 09:35:00" TO *]` | Sets changed at that moment or later. Values with a space need quotes. |
| Any value | `rarity:[* TO *]` | Cards that have a rarity, the same as `rarity:*`. |
| Nested field | `set.id:base1` | Cards whose set has the ID `base1`. |
| Nested array field | `attacks.name:thunderbolt` | Cards with at least one matching attack name. |

A range between numbers finds only plain numbers: `number:[1 TO 10]` leaves out
`TG04`, and `attacks.damage:[100 TO *]` leaves out `20×`. A date range that
cannot be read, such as `[2020/1/1 TO *]`, is refused with a 400.

## Search in Japanese

`GET /ja/v2/cards` takes the same filters. Japanese has no spaces, so a word
also ends where the script changes, such as from hiragana to katakana.

| Example `q` value | What it matches |
| --- | --- |
| `name:ピカチュウ` | **ピカチュウ**, **ピカチュウex** and **マチスのピカチュウ**. |
| `name:ミュウ` | **ミュウ** and **ミュウex**, not **ミュウツー**. |
| `name:*リザードン*` | Also names with more katakana around it, such as **メガリザードンXex**. |
| `!name:ピカチュウ` | A complete name of **ピカチュウ**. |

## Combine filters

Terms separated by spaces are combined with AND. A leading `-` excludes a
match. Use parentheses to group alternatives before applying another filter.

| Operation | Example `q` value | What it matches |
| --- | --- | --- |
| AND | `name:pikachu types:lightning` | A Pikachu name and Lightning type on the same card. |
| OR | `name:pikachu OR name:raichu` | Either name. |
| Exclusion | `name:pikachu -set.id:base1` | Pikachu cards outside the Base Set. |
| Exclusion with a word | `name:pikachu NOT set.id:base1` | The same as `-set.id:base1`. |
| Parentheses | `(name:pikachu OR name:raichu) set.id:base1` | Either name, limited to the Base Set. |

## Look up many cards

One search can name up to 500 cards: `id:base1-4 OR id:sv3-125 OR ...`. Split a
longer list into several searches, and set `pageSize=250` and read every page,
because a page has at most 250 cards. An address and its headers may have 16 KB
together. Anything longer gets a 431 whose message says so.

## Sort and select fields

`orderBy` takes a comma-separated list of fields. Ascending order is the
default. Prefix a field with `-` for descending order. `select` limits the
fields in each returned card. Dotted paths such as `set.name` keep the
corresponding nested field.

```sh
curl --get 'http://localhost:3000/v2/cards' \
  --data-urlencode 'q=name:pikachu' \
  --data-urlencode 'orderBy=-set.releaseDate,number' \
  --data-urlencode 'select=id,name,set.name'
```

This returns the newest sets first and sorts cards within the same release
date by card number. Each card contains `id`, `name`, and the set's `name`.
