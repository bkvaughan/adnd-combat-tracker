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

export interface RoundInfo {
  round: number;
  init: Initiative;
  surprise: Surprise;
  /** The surprise segments have been played out. */
  surpriseDone: boolean;
}

export type StepPhase = "surprise" | "first" | "body" | "last" | "slowed";

/** One turn in the round's sequence. A combatant can have several. */
export interface Step {
  /** Stable while the combatant keeps its place, so the tracker can hold on to it. */
  key: string;
  /** The combatant acting. */
  id: string;
  phase: StepPhase;
  /** The surprise segment, or the segment of the round a body step lands on. */
  segment: number | null;
  /** Lands at the same moment as a step of the other side. */
  together: boolean;
  /** The segment this weapon blow lands on if it is aimed at a spell caster. */
  vsCaster: number | null;
  /** Slowed out of any attack this round. */
  idle: boolean;
}

export const SEGMENTS_PER_ROUND = 10;

const opponent = (side: Side): Side => (side === "A" ? "B" : "A");

/**
 * The side that acts freely while the other stands surprised, or null once
 * that is over. Surprise opens the encounter, before any initiative (DMG p. 61).
 */
export function surprisingSide(info: RoundInfo): Side | null {
  if (info.round !== 1 || info.surpriseDone) return null;
  const lost = lostSegments(info.surprise);
  return lost.A > 0 ? "B" : lost.B > 0 ? "A" : null;
}

/** Each lost segment is a pass through the side that is not surprised. */
function surpriseSteps(combatants: Combatant[], surprise: Surprise, acting: Side): Step[] {
  const count = lostSegments(surprise)[opponent(acting)];
  const members = rosterSide(combatants, acting);
  return Array.from({ length: count }, (_, i) =>
    members.map((c): Step => ({
      key: `s${i + 1}:${c.id}`,
      id: c.id,
      phase: "surprise",
      segment: i + 1,
      together: false,
      vsCaster: null,
      idle: false,
    })),
  ).flat();
}

const PHASE_RANK: Record<StepPhase, number> = { surprise: 0, first: 1, body: 2, last: 3, slowed: 4 };

interface Draft {
  c: Combatant;
  tag: string;
  phase: StepPhase;
  segment: number | null;
  /** Orders steps that share a segment: before (-1), with (0) or after (+1) the rest. */
  bias: number;
  idle: boolean;
}

/**
 * A round once both sides have rolled. In outline:
 *
 * 1. First strikes: anyone with two or more attack routines, and the hasted
 *    (DMG p. 63, PHB p. 105).
 * 2. The body, by segment. A side's ordinary actions land on the segment shown
 *    on the other side's die, so the higher roll acts earlier (DMG p. 65). A
 *    spell lands on its casting time whichever side casts it.
 * 3. Last strikes: the second routine of those who struck first.
 * 4. The slowed, who always strike last (PHB p. 105).
 */
function roundSteps(combatants: Combatant[], init: Initiative, round: number): Step[] {
  if (init.A === null || init.B === null) return [];
  const die = (side: Side) => init[side]!;
  const tie = init.A === init.B;
  // On a tie nobody is first; the Party is merely listed first.
  const winner: Side = init.A >= init.B ? "A" : "B";
  const slot = (side: Side) => die(opponent(side));

  const drafts: Draft[] = [];
  const add = (c: Combatant, tag: string, phase: StepPhase, segment: number | null = null, bias = 0, idle = false) =>
    drafts.push({ c, tag, phase, segment, bias, idle });
  const numbered = (tag: string, i: number) => (i === 0 ? tag : `${tag}${i + 1}`);

  for (const c of combatants) {
    const slowed = c.speed === "slowed";
    if (c.action === "spell") {
      // Haste does not quicken a spell. Without a casting time it is placed as
      // an ordinary action; one too long for the round sits after the last segment.
      const lands = c.castingTime === null ? slot(c.side) : Math.min(c.castingTime, SEGMENTS_PER_ROUND + 1);
      add(c, "body", "body", lands);
    } else if (c.action === "melee") {
      const routines = routinesInRound(c.attacks, round, c.speed);
      if (slowed) {
        for (let i = 0; i < Math.max(routines, 1); i++) add(c, numbered("slow", i), "slowed", null, 0, routines === 0);
      } else if (routines >= 2) {
        add(c, "first", "first");
        // A third or fourth routine falls in the middle with everyone else's.
        for (let i = 0; i < routines - 2; i++) add(c, numbered("body", i), "body", slot(c.side));
        add(c, "last", "last");
      } else {
        add(c, "body", "body", slot(c.side));
      }
    } else if (slowed) {
      add(c, "slow", "slowed");
    } else if (c.speed === "hasted" && c.action !== null) {
      add(c, "first", "first");
    } else if (c.action === "missile") {
      // Dexterity adjusts the die for this one's missile fire only (DMG p. 64),
      // which can put the shot before, with or after the other side's actions.
      const mine = Math.sign(die(c.side) + c.reaction - die(opponent(c.side)));
      const sides = Math.sign(die(c.side) - die(opponent(c.side)));
      if (mine === sides) add(c, "body", "body", slot(c.side));
      else add(c, "body", "body", slot(opponent(c.side)), -mine);
    } else {
      add(c, "body", "body", slot(c.side));
    }
  }

  const sideRank = (side: Side) => (side === winner ? 0 : 1);
  // Tied blows are simultaneous unless both are with weapons, when the lower
  // speed factor strikes first (DMG p. 66). Natural weapons have no factor.
  const speedRank = (c: Combatant) => (tie && c.action === "melee" ? c.speedFactor ?? 0 : 0);
  drafts.sort(
    (a, b) =>
      PHASE_RANK[a.phase] - PHASE_RANK[b.phase] ||
      (a.segment ?? 0) - (b.segment ?? 0) ||
      a.bias - b.bias ||
      speedRank(a.c) - speedRank(b.c) ||
      sideRank(a.c.side) - sideRank(b.c.side) ||
      byName(a.c, b.c) ||
      a.tag.localeCompare(b.tag),
  );

  // A weapon set against a charge strikes before the charger does (DMG p. 66).
  for (const set of drafts.filter((d) => d.c.action === "set")) {
    const from = drafts.indexOf(set);
    const charge = drafts.findIndex((d) => d.c.action === "charge" && d.c.side !== set.c.side);
    if (charge === -1 || charge > from) continue;
    drafts.splice(from, 1);
    drafts.splice(charge, 0, { ...set, phase: drafts[charge].phase, segment: drafts[charge].segment, bias: -2 });
  }

  // Spells an attacker might try to stop: those that finish within the round.
  const casts = (side: Side) =>
    combatants.some(
      (c) => c.side === side && c.action === "spell" && c.castingTime !== null && c.castingTime <= SEGMENTS_PER_ROUND,
    );
  const group = (d: Draft) => `${d.phase}|${d.segment}|${d.bias}`;
  const sidesIn = new Map<string, Set<Side>>();
  for (const d of drafts) sidesIn.set(group(d), (sidesIn.get(group(d)) ?? new Set<Side>()).add(d.c.side));

  return drafts.map((d): Step => {
    const { c } = d;
    // Against a caster on the side with initiative, a weapon lands on its speed
    // factor less the losing die, taken as positive; on a tie the factor stands
    // (DMG pp. 66-67). Other attacks on a caster keep their ordinary segment.
    const aimsLate = tie || c.side !== winner;
    const vsCaster =
      d.phase === "body" && c.action === "melee" && c.speedFactor !== null && aimsLate && casts(opponent(c.side))
        ? tie
          ? c.speedFactor
          : Math.abs(c.speedFactor - die(c.side))
        : null;
    return {
      key: `${d.tag}:${c.id}`,
      id: c.id,
      phase: d.phase,
      segment: d.segment,
      // Outside the body the sides only coincide when the dice are tied.
      together: sidesIn.get(group(d))!.size === 2 && (d.phase === "body" || tie),
      vsCaster,
      idle: d.idle,
    };
  });
}

/** The sequence to step through: surprise segments first, then the round. */
export function steps(combatants: Combatant[], info: RoundInfo): Step[] {
  const acting = surprisingSide(info);
  return acting
    ? surpriseSteps(combatants, info.surprise, acting)
    : roundSteps(combatants, info.init, info.round);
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
