"""Uses the original API's own Python SDK, unchanged, against a server: python e2e/python_sdk.py <address>

Needs: pip install pokemontcgsdk
"""
import sys

import pokemontcgsdk.querybuilder

# Before the import of Card, as docs/sdks/python.md says.
pokemontcgsdk.querybuilder.__endpoint__ = sys.argv[1].rstrip("/") + "/v2"

from pokemontcgsdk import Card, Rarity, Set, Subtype, Supertype, Type
from pokemontcgsdk.restclient import PokemonTcgException

card = Card.find("xy7-54")
assert (card.name, card.set.id, card.hp) == ("Gardevoir", "xy7", "130"), card
found = Card.where(q="set.name:generations subtypes:mega")
assert found and all("MEGA" in one.subtypes for one in found), found
assert len(Card.where(page=2, pageSize=100)) == 100
sets = Set.all()
assert len(sets) > 200 and Set.find("base1").name == "Base"
# Goes through more than one page by itself, and builds each card from the answer.
assert len(Card.where(q="name:pikachu OR name:charizard OR name:eevee", pageSize=100)) > 200
for kind, value in ((Type, "Fire"), (Subtype, "Stage 1"), (Supertype, "Trainer"), (Rarity, "Common")):
    assert value in kind.all(), kind
try:
    Card.find("none")
    raise SystemExit("an unknown card did not raise an error")
except PokemonTcgException:
    pass
print("The Python SDK works")
