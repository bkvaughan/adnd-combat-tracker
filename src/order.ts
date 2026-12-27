export type Side = "A" | "B";

// What a side may do with its part of the round, in the order the DMG lists
// them (p. 61, step 4, A to H). "Await action" is left out: it is the same as
// declaring nothing. "other" is ours, for whatever the list does not cover.
export const ACTIONS = [
  "flee",
  "parley",
  "missile",
  "device",
  "spell",
  "turn",
  "close",
  "charge",
  "set",
  "melee",
  "grapple",
  "other",
] as const;
export type ActionKey = (typeof ACTIONS)[number];

/** Actions that need a few words to be clear: which spell, which device, what "other" is. */
export function takesNote(action: ActionKey | null): boolean {
  return action === "spell" || action === "device" || action === "other";
}

/** Only a spell is declared with a casting time. */
export function takesCastingTime(action: ActionKey | null): boolean {
  return action === "spell";
}

// Attack routines per round: fighters use 1, 3/2 and 2 (PHB p. 25); the rest
// come from the monks' open hand table (PHB p. 31).
export const ATTACK_RATES = ["1", "5/4", "3/2", "2", "5/2", "3", "4"] as const;
export type AttackRate = (typeof ATTACK_RATES)[number];

export const SPEEDS = ["normal", "hasted", "slowed"] as const;
export type Speed = (typeof SPEEDS)[number];

export interface Combatant {
  id: string;
  name: string;
  side: Side;
  action: ActionKey | null;
  /** Free text for the action: the spell being cast, the device used. */
  note: string;
  /** Casting time in segments, declared with a spell. */
  castingTime: number | null;
  attacks: AttackRate;
  speed: Speed;
  /** Weapon speed factor: decides tied initiative and attacks on casters. */
  speedFactor: number | null;
  /** Dexterity reaction adjustment, -3 to +3: shifts this one's surprise. */
  reaction: number;
  imageUrl?: string;
  visible: boolean;
}

export type Initiative = Record<Side, number | null>;

export interface SurpriseRoll {
  /** The d6, or null when this side is not rolled for (it cannot be surprised). */
  die: number | null;
  /** Surprised when the die is this or lower: 2 normally, 1 with a ranger. */
  on: number;
}
export type Surprise = Record<Side, SurpriseRoll>;

export const NORMAL_SURPRISE_ON = 2;

function surprisedBy(roll: SurpriseRoll): number {
  return roll.die !== null && roll.die <= roll.on ? roll.die : 0;
}

/**
 * Segments each side stands inactive at the start of the encounter. Each pip
 * of a surprised die is one segment; when both sides are surprised the lesser
 * is taken from the greater (DMG p. 61).
 */
export function lostSegments(surprise: Surprise): Record<Side, number> {
  const a = surprisedBy(surprise.A);
  const b = surprisedBy(surprise.B);
  return { A: Math.max(0, a - b), B: Math.max(0, b - a) };
}

/**
 * One combatant's share of their side's surprise. A Dexterity bonus takes
 * segments off and a penalty adds them, but it never creates surprise where
 * the side has none (DMG p. 62).
 */
export function individualLostSegments(sideSegments: number, reaction: number): number {
  if (sideSegments <= 0) return 0;
  return Math.max(0, sideSegments - reaction);
}

/**
 * Attack routines a combatant gets in a given round. Haste doubles the rate
 * and slow halves it (PHB pp. 74-75).
 *
 * The books place the extra attack of a fractional rate differently: a 3/2
 * fighter has two routines in odd-numbered rounds (DMG p. 63), while the
 * monks' table puts the extra attack at the end of the sequence (PHB p. 31).
 * 3/2 follows the DMG here, monks included; 5/4 and 5/2 follow the PHB.
 */
export function routinesInRound(rate: AttackRate, round: number, speed: Speed = "normal"): number {
  const [attacks, rounds] = rate.includes("/") ? rate.split("/").map(Number) : [Number(rate), 1];
  const multiplier = speed === "hasted" ? 2 : 1;
  const divisor = speed === "slowed" ? 2 : 1;
  // Work in whole attacks over a whole cycle so fractions never round away.
  const perCycle = attacks * multiplier;
  const cycle = rounds * divisor;
  const base = Math.floor(perCycle / cycle);
  const extras = perCycle - base * cycle;
  if (extras === 0) return base;
  const position = (round - 1) % cycle;
  const extraFirst = rate === "3/2";
  const getsExtra = extraFirst ? position < extras : position >= cycle - extras;
  return base + (getsExtra ? 1 : 0);
}

function byName(a: Combatant, b: Combatant): number {
  return (
    a.name.localeCompare(b.name, undefined, { numeric: true }) ||
    a.id.localeCompare(b.id)
  );
}

/** One side as displayed: a fixed order by name, so rows hold still. */
export function rosterSide(combatants: Combatant[], side: Side): Combatant[] {
  return combatants.filter((c) => c.side === side).sort(byName);
}

/** Which side acts first. Until both sides have rolled, keep a fixed order. */
export function sideOrder(init: Initiative): { sides: Side[]; tie: boolean } {
  const { A, B } = init;
  if (A === null || B === null) return { sides: ["A", "B"], tie: false };
  if (A === B) return { sides: ["A", "B"], tie: true };
  return { sides: A > B ? ["A", "B"] : ["B", "A"], tie: false };
}

/**
 * The order combatants are stepped through: the side with initiative, then
 * the other (DMG p. 61, steps 4 and 5). On a tie both sides act at once; the
 * list still runs Party then Foes so there is something to step through.
 *
 * Not yet applied: first and last strikes for multiple routines, spells by
 * casting time, weapon speed factors, charges and the surprise segments.
 */
export function turnOrder(combatants: Combatant[], init: Initiative): Combatant[] {
  return sideOrder(init).sides.flatMap((side) => rosterSide(combatants, side));
}

/**
 * Who takes over when the active combatant drops out of the order: whoever
 * was due next, so the round carries on from the same place. If nobody was
 * left to act it falls back to the one before, never restarting the round.
 */
export function successor(
  previousOrder: string[],
  activeId: string,
  remaining: string[],
): string | null {
  const index = previousOrder.indexOf(activeId);
  if (index === -1) return null;
  const stillHere = (id: string) => remaining.includes(id);
  return (
    previousOrder.slice(index + 1).find(stillHere) ??
    previousOrder.slice(0, index).reverse().find(stillHere) ??
    null
  );
}

/**
 * The next active combatant. Returns "end" when stepping past the last one,
 * and null when stepping back before the first.
 */
export function step(
  order: string[],
  activeId: string | null,
  direction: 1 | -1,
): string | null | "end" {
  if (order.length === 0) return null;
  const index = activeId === null ? -1 : order.indexOf(activeId);
  if (direction === 1) {
    if (index === -1) return order[0];
    return index < order.length - 1 ? order[index + 1] : "end";
  }
  return index > 0 ? order[index - 1] : null;
}
