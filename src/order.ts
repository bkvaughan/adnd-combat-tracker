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

// Missiles loosed per round: bows and daggers 2, darts 3, a heavy crossbow one
// every other round, most else 1 (PHB p. 38).
export const MISSILE_RATES = ["1/2", "1", "2", "3"] as const;
export type MissileRate = (typeof MISSILE_RATES)[number];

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
  /** The spell was interrupted before it could finish, and is lost (DMG p. 65). */
  spoiled: boolean;
  attacks: AttackRate;
  /** Missiles loosed per round with the weapon in hand. */
  shots: MissileRate;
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
 * How many of `attacks` every `rounds` rounds fall in a given round, in whole
 * attacks so fractions never round away. The odd attack comes at the start of
 * the cycle or at its end.
 */
function spread(attacks: number, rounds: number, round: number, extraFirst: boolean): number {
  const base = Math.floor(attacks / rounds);
  const extras = attacks - base * rounds;
  if (extras === 0) return base;
  const position = (round - 1) % rounds;
  const getsExtra = extraFirst ? position < extras : position >= rounds - extras;
  return base + (getsExtra ? 1 : 0);
}

/**
 * Attack routines, or missiles loosed, in a given round. Haste doubles the
 * rate and slow halves it (PHB pp. 74-75).
 *
 * The books place the extra attack of a fractional rate differently: a 3/2
 * fighter has two routines in odd-numbered rounds (DMG p. 63), while the
 * monks' table puts the extra attack at the end of the sequence (PHB p. 31).
 * 3/2 follows the DMG here, monks included; 5/4 and 5/2 follow the PHB. A
 * heavy crossbow (1/2) is taken to start loaded, so it shoots in odd rounds.
 *
 * `times` multiplies the rate: ready missiles fly at three times the usual
 * rate in a surprise segment (DMG p. 62).
 */
export function routinesInRound(
  rate: AttackRate | MissileRate,
  round: number,
  speed: Speed = "normal",
  times = 1,
): number {
  const [attacks, rounds] = rate.includes("/") ? rate.split("/").map(Number) : [Number(rate), 1];
  const multiplier = speed === "hasted" ? 2 : 1;
  const divisor = speed === "slowed" ? 2 : 1;
  const extraFirst = rate === "3/2" || rate === "1/2";
  return spread(attacks * multiplier * times, rounds * divisor, round, extraFirst);
}

/** What a combatant has declared for the round. */
export type Declared = Pick<Combatant, "action" | "note" | "castingTime" | "spoiled">;
export const NOTHING_DECLARED: Declared = { action: null, note: "", castingTime: null, spoiled: false };

/**
 * What a combatant's declaration becomes once some segments have gone by. A
 * spell still being cast carries on with that much less to go; anything else
 * is over and done with.
 */
export function carriedOver(c: Combatant, segmentsGone: number): Declared {
  const stillCasting =
    c.action === "spell" && !c.spoiled && c.castingTime !== null && c.castingTime > segmentsGone;
  return stillCasting
    ? { action: "spell", note: c.note, castingTime: c.castingTime! - segmentsGone, spoiled: false }
    : NOTHING_DECLARED;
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
  /** No attack or shot falls to this combatant now: slowed, or reloading. */
  idle: boolean;
  /** Attack routines or missiles this turn covers: more than one only in a surprise segment. */
  count: number;
  /** For a spell: still being cast at this point, taking effect, or lost. */
  spell: "casting" | "lands" | "lost" | null;
  /**
   * On tied dice, a much faster weapon strikes twice before a slower one:
   * the lowest opposing speed factor that earns this (DMG p. 66), when some
   * opponent has one.
   */
  twiceVs: number | null;
  /** Likewise for two blows before and a third with the slower weapon. */
  thriceVs: number | null;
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

/**
 * Surprise segments in which a combatant is free to act. The side that is not
 * surprised has them all; a Dexterity bonus frees one of the surprised from
 * the last of theirs (DMG p. 62).
 */
function freeSegments(c: Combatant, surprise: Surprise): number {
  const lost = lostSegments(surprise);
  const total = Math.max(lost.A, lost.B);
  return Math.max(0, total - individualLostSegments(lost[c.side], c.reaction));
}

/**
 * Each lost segment is a pass through everyone free to act in it. The side
 * taken by surprise cannot respond, so order within a segment does not matter.
 */
function surpriseSteps(combatants: Combatant[], surprise: Surprise, acting: Side): Step[] {
  const total = lostSegments(surprise)[opponent(acting)];
  const everyone = [...rosterSide(combatants, acting), ...rosterSide(combatants, opponent(acting))];
  const sequence: Step[] = [];
  for (let segment = 1; segment <= total; segment++) {
    for (const c of everyone) {
      // Counted from this one's own first free segment.
      const turn = segment - (total - freeSegments(c, surprise));
      if (turn < 1) continue;
      // Each segment serves as a whole round for blows, and ready missiles
      // fly at three times their rate (DMG p. 62).
      const count =
        c.action === "melee"
          ? routinesInRound(c.attacks, turn, c.speed)
          : c.action === "missile"
            ? routinesInRound(c.shots, turn, c.speed, 3)
            : 1;
      // Only a spell of one segment goes off at once; longer ones are begun
      // in the first segment and take their time (DMG p. 61).
      const time = c.action === "spell" ? c.castingTime : null;
      const spell =
        time === null || time < turn ? null : c.spoiled ? "lost" : time === turn ? "lands" : "casting";
      sequence.push({
        key: `s${segment}:${c.id}`,
        id: c.id,
        phase: "surprise",
        segment,
        together: false,
        vsCaster: null,
        idle: count === 0,
        count,
        spell,
        twiceVs: null,
        thriceVs: null,
      });
    }
  }
  return sequence;
}

/**
 * Declarations that change when the surprise segments end. A spell begun in
 * them is that much nearer done when the round opens, or already cast.
 */
export function afterSurprise(
  combatants: Combatant[],
  surprise: Surprise,
): { id: string; declared: Declared }[] {
  return combatants
    .filter((c) => c.action === "spell" && freeSegments(c, surprise) > 0 && (c.spoiled || c.castingTime !== null))
    .map((c) => ({ id: c.id, declared: carriedOver(c, freeSegments(c, surprise)) }));
}

const PHASE_RANK: Record<StepPhase, number> = { surprise: 0, first: 1, body: 2, last: 3, slowed: 4 };

interface Draft {
  c: Combatant;
  tag: string;
  phase: StepPhase;
  /** Where in its phase: the segment in the body, the side's standing elsewhere. */
  at: number;
  /** Orders steps that share a place: before (-1), with (0) or after (+1) the rest. */
  bias: number;
  idle: boolean;
}

/**
 * A round once both sides have rolled. In outline:
 *
 * 1. First strikes: anyone with two or more attack routines or missiles this
 *    round, and the hasted (DMG p. 63, PHB p. 105).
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
  /** The segment a side's ordinary actions land on. */
  const slot = (side: Side) => die(opponent(side));
  /** A side's place among first strikes, last strikes and the slowed. */
  const standing = (side: Side) => (tie || side === winner ? 0 : 1);

  const drafts: Draft[] = [];
  const numbered = (tag: string, i: number) => (i === 0 ? tag : `${tag}${i + 1}`);
  /** Adds one turn, placed by `place`: the body's segment or the side's standing. */
  const add = (c: Combatant, tag: string, phase: StepPhase, idle = false) => {
    const place = phase === "body" ? slot : standing;
    let at = place(c.side);
    let bias = 0;
    if (c.action === "missile") {
      // Dexterity adjusts the die for this one's missile fire only (DMG p. 64),
      // which can put the shot before, with or after the other side's actions.
      const mine = Math.sign(die(c.side) + c.reaction - die(opponent(c.side)));
      const sides = Math.sign(die(c.side) - die(opponent(c.side)));
      if (mine !== sides) {
        at = place(opponent(c.side));
        bias = -mine;
      }
    }
    drafts.push({ c, tag, phase, at, bias, idle });
  };

  for (const c of combatants) {
    const slowed = c.speed === "slowed";
    const hasted = c.speed === "hasted";
    if (c.action === "spell") {
      // Haste does not quicken a spell. Without a casting time it is placed as
      // an ordinary action; one too long for the round sits after the last segment.
      const lands = c.castingTime === null ? slot(c.side) : Math.min(c.castingTime, SEGMENTS_PER_ROUND + 1);
      drafts.push({ c, tag: "body", phase: "body", at: lands, bias: 0, idle: false });
    } else if (c.action === "melee" || c.action === "missile" || c.action === "charge") {
      // Missiles loosed twice or more a round are ordered like attack
      // routines: the books give no other rule for them.
      const blows = routinesInRound(c.action === "missile" ? c.shots : c.attacks, round, c.speed);
      // A charge has ground to cover, so it comes in its side's ordinary turn
      // unless hasted; a second routine still falls last.
      const leads = c.action !== "charge" || hasted;
      if (slowed) {
        for (let i = 0; i < Math.max(blows, 1); i++) add(c, numbered("slow", i), "slowed", blows === 0);
      } else if (blows >= 2) {
        add(c, leads ? "first" : "body", leads ? "first" : "body");
        // A third or fourth routine falls in the middle with everyone else's.
        for (let i = 0; i < blows - 2; i++) add(c, numbered("body", leads ? i : i + 1), "body");
        add(c, "last", "last");
      } else if (hasted && blows === 1) {
        add(c, "first", "first");
      } else {
        // None at all is a heavy crossbow being reloaded.
        add(c, "body", "body", blows === 0);
      }
    } else if (slowed) {
      add(c, "slow", "slowed");
    } else if (hasted && c.action !== null) {
      add(c, "first", "first");
    } else {
      add(c, "body", "body");
    }
  }

  const sideRank = (side: Side) => (side === winner ? 0 : 1);
  // Tied blows are simultaneous unless both are with weapons, when the lower
  // speed factor strikes first (DMG p. 66). Natural weapons have no factor,
  // and the factor does not count when closing or charging.
  const speedRank = (c: Combatant) => (tie && c.action === "melee" ? c.speedFactor ?? 0 : 0);
  drafts.sort(
    (a, b) =>
      PHASE_RANK[a.phase] - PHASE_RANK[b.phase] ||
      a.at - b.at ||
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
    drafts.splice(charge, 0, { ...set, phase: drafts[charge].phase, at: drafts[charge].at, bias: -2 });
  }

  // Spells an attacker might try to stop: those that finish within the round.
  const casts = (side: Side) =>
    combatants.some(
      (c) =>
        c.side === side &&
        c.action === "spell" &&
        !c.spoiled &&
        c.castingTime !== null &&
        c.castingTime <= SEGMENTS_PER_ROUND,
    );
  /** Speed factors of the weapons a side is striking with. */
  const weapons = (side: Side) =>
    combatants
      .filter((c) => c.side === side && c.action === "melee" && c.speedFactor !== null)
      .map((c) => c.speedFactor!);
  const group = (d: Draft) => `${d.phase}|${d.at}|${d.bias}`;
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
    // On tied dice a weapon slower by twice this one's factor, or by 5, takes
    // two blows before its own; slower by 10, a third along with it (DMG p. 66).
    const factor = tie && c.action === "melee" ? c.speedFactor : null;
    const slowerBy = (gap: number) =>
      factor !== null && weapons(opponent(c.side)).some((other) => other >= factor + gap) ? factor + gap : null;
    return {
      key: `${d.tag}:${c.id}`,
      id: c.id,
      phase: d.phase,
      segment: d.phase === "body" ? d.at : null,
      together: sidesIn.get(group(d))!.size === 2,
      vsCaster,
      idle: d.idle,
      count: 1,
      spell:
        c.action !== "spell"
          ? null
          : c.spoiled
            ? "lost"
            : d.at > SEGMENTS_PER_ROUND
              ? "casting"
              : "lands",
      // A factor of 0 would otherwise beat every weapon, itself included.
      twiceVs: factor === null ? null : slowerBy(Math.max(1, Math.min(2 * factor, 5))),
      thriceVs: slowerBy(10),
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
