# AD&D Combat Tracker

An [Owlbear Rodeo](https://www.owlbear.rodeo) extension that keeps the order of
a first edition AD&D melee round: surprise, declarations, initiative, and who
acts when. It tracks order only, not hit points.

This is an unofficial fan project, not affiliated with or endorsed by Wizards
of the Coast. It contains no rulebook text; you need the Players Handbook and
Dungeon Masters Guide to play.

## Install

In Owlbear Rodeo open **Extensions**, choose **Add Custom Extension**, and paste:

```
https://bkvaughan.github.io/adnd-combat-tracker/manifest.json
```

If the popover says its background page is not answering, reload the room.

## Using it

1. **Add combatants.** As referee, select tokens on the map and press **+**
   beside Party or Foes (or right-click a token). Players see the Party's side
   and can declare for it; the Foes' declarations stay hidden from them until
   both sides have rolled.
2. **Surprise (first round only).** Enter or roll a surprise die for each side
   that could be surprised, and set the roll that surprises it. The side that is
   not surprised is stepped through once for every segment the other has lost.
3. **Declare.** Pick each combatant's action for the round. A spell takes its
   casting time in segments. Declaring on a token that is part of the map
   selection applies to every selected combatant on that side.
4. **Roll initiative** for both sides, then press **Start** and step through
   the round with **Next**. A ring on the map marks whose turn it is.
5. **End round** clears the declarations and dice for the next round. A spell
   still being cast carries over with ten segments less to go.

The sliders button on a row (referee only) sets what stays with a combatant
from round to round: attacks per round, missiles per round, hasted or slowed,
weapon speed factor, and the Dexterity adjustment.

## How the round is ordered

- **First strikes:** anyone with two or more attacks or missiles this round,
  and anyone hasted.
- **The body of the round, by segment:** each side's ordinary actions land on
  the segment shown on the other side's die, so the higher roll acts earlier.
  A spell lands on its casting time, whichever side casts it.
- **Last strikes:** the second attack of those who struck first.
- **The slowed,** last of all.

On tied dice everything lands together, and weapons strike in speed factor
order. Also handled: a 3/2 fighter's extra attack in odd rounds, Dexterity
moving a missile shot ahead of or behind the other side, a weapon set against a
charge, the segment a weapon would land on against a spell caster, and the
extra blows a much faster weapon gets on a tie.

The tracker does not know who is attacking whom, so anything that depends on
the target is shown as a hint on the row for the referee to apply. Where the
books are silent or disagree, the tracker makes a choice; these are the main
ones:

- All ordinary actions use the other side's die as their segment (the DMG says
  this of attacks on spell casters).
- Haste and slow act on the individual, not on the whole side's initiative.
- Two or more missiles a round are ordered like multiple attack routines.
- A charger with two attack routines charges in turn and strikes again last.
- A spell begun during surprise is that many segments nearer done when the
  round opens.

Not handled: weapon length at the end of a charge, and the weaponless combat
procedure (a grapple is simply placed in its side's turn).

## Development

```
npm install
npm run dev            # dev server; add http://localhost:5173/adnd-combat-tracker/manifest.json in Owlbear
npm test               # the ordering rules (src/order.ts)
npm run build          # typecheck and production build
npm run preview:mock   # the popover in a plain browser tab, against a stand-in for Owlbear
```

A push to `main` tests, builds and publishes to GitHub Pages.
