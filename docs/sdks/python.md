# Python

Works with [`pokemontcgsdk`](https://github.com/PokemonTCG/pokemon-tcg-sdk-python). Set the address before your first request:

```python
import pokemontcgsdk.querybuilder

pokemontcgsdk.querybuilder.__endpoint__ = 'https://your-server/v2'

from pokemontcgsdk import Card

card = Card.find('xy7-54')
print(card.name)  # Gardevoir
```

Everything else stays the same. No API key is needed.
