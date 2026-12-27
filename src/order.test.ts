import { describe, expect, it } from "vitest";
import {
  NOTHING_DECLARED,
  ActionKey,
  AttackRate,
  Combatant,
  RoundInfo,
  Speed,
  Surprise,
  afterSurprise,
  carriedOver,
  individualLostSegments,
  lostSegments,
  routinesInRound,
  sideOrder,
  step,
  steps,
  successor,
  surprisingSide,
  takesCastingTime,
  takesNote,
} from "./order";

function combatant(id: string, side: "A" | "B"): Combatant {
  return {
    id,
    name: id,
    side,
    action: null,
    note: "",
    castingTime: null,
    spoiled: false,
    attacks: "1",
    shots: "1",
    speed: "normal",
    speedFactor: null,
    reaction: 0,
    visible: true,
  };
}

const surprise = (a: number | null, b: number | null, onA = 2, onB = 2): Surprise => ({
  A: { die: a, on: onA },
  B: { die: b, on: onB },
});

describe("lostSegments", () => {
  it("costs the surprised side one segment per pip", () => {
    expect(lostSegments(surprise(2, 5))).toEqual({ A: 2, B: 0 });
    expect(lostSegments(surprise(4, 1))).toEqual({ A: 0, B: 1 });
  });

  it("leaves nobody surprised when neither die is low enough", () => {
    expect(lostSegments(surprise(3, 6))).toEqual({ A: 0, B: 0 });
  });

  it("takes the lesser surprise from the greater when both are surprised", () => {
    expect(lostSegments(surprise(2, 1))).toEqual({ A: 1, B: 0 });
    expect(lostSegments(surprise(2, 2))).toEqual({ A: 0, B: 0 });
  });

  // DMG p. 62: A is surprised on 1-2, B only on 1.
  it("follows the first DMG example", () => {
    expect(lostSegments(surprise(2, 1, 2, 1))).toEqual({ A: 1, B: 0 });
    expect(lostSegments(surprise(2, 2, 2, 1))).toEqual({ A: 2, B: 0 });
  });

  // DMG p. 62: B surprises A on 4 in 6, and A rolls a 4.
  it("follows the second DMG example", () => {
    expect(lostSegments(surprise(4, 3, 4))).toEqual({ A: 4, B: 0 });
    expect(lostSegments(surprise(4, 1, 4))).toEqual({ A: 3, B: 0 });
    expect(lostSegments(surprise(4, 2, 4))).toEqual({ A: 2, B: 0 });
  });

  it("does not surprise a side that is not rolled for", () => {
    expect(lostSegments(surprise(null, 1))).toEqual({ A: 0, B: 1 });
  });
});

describe("individualLostSegments", () => {
  it("takes a Dexterity bonus off and adds a penalty", () => {
    expect(individualLostSegments(2, 1)).toBe(1);
    expect(individualLostSegments(2, -1)).toBe(3);
    expect(individualLostSegments(1, 3)).toBe(0);
  });

  it("never creates surprise where the side has none", () => {
    expect(individualLostSegments(0, -3)).toBe(0);
  });
});

describe("routinesInRound", () => {
  const over = (rate: AttackRate, rounds: number, speed: Speed = "normal") =>
    Array.from({ length: rounds }, (_, i) => routinesInRound(rate, i + 1, speed));

  it("gives whole rates every round", () => {
    expect(over("1", 3)).toEqual([1, 1, 1]);
    expect(over("2", 3)).toEqual([2, 2, 2]);
  });

  // DMG p. 63: twice in every odd-numbered round.
  it("gives a 3/2 fighter the extra routine in odd rounds", () => {
    expect(over("3/2", 4)).toEqual([2, 1, 2, 1]);
  });

  // PHB p. 31: the additional attack comes at the end of the sequence.
  it("gives the monks' rates their extra attack at the end", () => {
    expect(over("5/4", 8)).toEqual([1, 1, 1, 2, 1, 1, 1, 2]);
    expect(over("5/2", 4)).toEqual([2, 3, 2, 3]);
  });

  // DMG p. 63: a hasted 3/2 fighter attacks three times per round.
  it("doubles the rate when hasted", () => {
    expect(over("3/2", 2, "hasted")).toEqual([3, 3]);
    expect(over("1", 2, "hasted")).toEqual([2, 2]);
  });

  it("halves the rate when slowed", () => {
    expect(over("2", 2, "slowed")).toEqual([1, 1]);
    expect(over("1", 4, "slowed")).toEqual([0, 1, 0, 1]);
    expect(over("3/2", 4, "slowed").reduce((sum, n) => sum + n, 0)).toBe(3);
  });
});

describe("sideOrder", () => {
  it("puts the higher roll first", () => {
    expect(sideOrder({ A: 2, B: 5 })).toEqual({ sides: ["B", "A"], tie: false });
    expect(sideOrder({ A: 6, B: 5 })).toEqual({ sides: ["A", "B"], tie: false });
  });

  it("reports a tie", () => {
    expect(sideOrder({ A: 3, B: 3 })).toEqual({ sides: ["A", "B"], tie: true });
  });

  it("keeps a fixed order until both sides have rolled", () => {
    expect(sideOrder({ A: null, B: 6 })).toEqual({ sides: ["A", "B"], tie: false });
  });
});

describe("steps", () => {
  const fighter = (id: string, side: "A" | "B", more: Partial<Combatant> = {}): Combatant => ({
    ...combatant(id, side),
    action: "melee",
    ...more,
  });
  const round = (init: { A: number | null; B: number | null }, n = 1): RoundInfo => ({
    round: n,
    init,
    surprise: surprise(null, null),
    surpriseDone: false,
  });
  const keys = (list: Combatant[], info: RoundInfo) => steps(list, info).map((s) => s.key);
  const find = (list: Combatant[], info: RoundInfo, key: string) =>
    steps(list, info).find((s) => s.key === key)!;

  it("has no order until both sides have rolled", () => {
    expect(steps([fighter("Aggro", "A")], round({ A: 4, B: null }))).toEqual([]);
  });

  it("runs the higher roll first, each side by name", () => {
    const list = [fighter("Orc 10", "B"), fighter("Orc 2", "B"), fighter("Cleric", "A"), fighter("Aggro", "A")];
    expect(keys(list, round({ A: 1, B: 4 }))).toEqual(["body:Orc 2", "body:Orc 10", "body:Aggro", "body:Cleric"]);
    expect(keys(list, round({ A: 4, B: 1 }))).toEqual(["body:Aggro", "body:Cleric", "body:Orc 2", "body:Orc 10"]);
  });

  // DMG p. 65: a side's actions land on the segment shown on the other side's die.
  it("lands each side on the segment of the other side's die", () => {
    const list = [fighter("Aggro", "A"), fighter("Orc", "B")];
    const info = round({ A: 5, B: 2 });
    expect(find(list, info, "body:Aggro").segment).toBe(2);
    expect(find(list, info, "body:Orc").segment).toBe(5);
  });

  describe("multiple attack routines", () => {
    const lord = fighter("Lord", "A", { attacks: "3/2" });
    const orc = fighter("Orc", "B");

    // DMG p. 63: first and last, whoever won the initiative.
    it("strikes first and last in a round with two routines", () => {
      expect(keys([lord, orc], round({ A: 1, B: 6 }))).toEqual(["first:Lord", "body:Orc", "last:Lord"]);
    });

    it("strikes once, in turn, in a round with one routine", () => {
      expect(keys([lord, orc], round({ A: 1, B: 6 }, 2))).toEqual(["body:Orc", "body:Lord"]);
    });

    it("lets initiative order the two sides' first and last strikes", () => {
      const chief = fighter("Chief", "B", { attacks: "2" });
      expect(keys([lord, orc, chief], round({ A: 2, B: 5 }))).toEqual([
        "first:Chief",
        "first:Lord",
        "body:Orc",
        "last:Chief",
        "last:Lord",
      ]);
    });

    it("puts a third routine in the middle", () => {
      const hasted = fighter("Lord", "A", { attacks: "3/2", speed: "hasted" });
      expect(keys([hasted, orc], round({ A: 6, B: 1 }))).toEqual(["first:Lord", "body:Lord", "body:Orc", "last:Lord"]);
    });
  });

  describe("haste and slow", () => {
    it("lets the hasted act first, but does not quicken a spell", () => {
      const archer = fighter("Archer", "B", { action: "missile", speed: "hasted" });
      const mage = fighter("Mage", "B", { action: "spell", castingTime: 3, speed: "hasted" });
      const list = [fighter("Aggro", "A"), archer, mage];
      expect(keys(list, round({ A: 6, B: 1 }))).toEqual(["first:Archer", "body:Aggro", "body:Mage", "last:Archer"]);
    });

    it("leaves the slowed until last, after the last strikes", () => {
      const lord = fighter("Lord", "A", { attacks: "2" });
      const sluggard = fighter("Sluggard", "A", { attacks: "2", speed: "slowed" });
      expect(keys([lord, sluggard, fighter("Orc", "B")], round({ A: 6, B: 1 }))).toEqual([
        "first:Lord",
        "body:Orc",
        "last:Lord",
        "slow:Sluggard",
      ]);
    });

    it("shows a slowed fighter with no attack this round as idle", () => {
      const sluggard = fighter("Sluggard", "A", { speed: "slowed" });
      const info = round({ A: 6, B: 1 });
      expect(find([sluggard], info, "slow:Sluggard").idle).toBe(true);
      expect(find([sluggard], { ...info, round: 2 }, "slow:Sluggard").idle).toBe(false);
    });
  });

  describe("spells", () => {
    const aggro = fighter("Aggro", "A");
    const orc = fighter("Orc", "B");
    const info = round({ A: 5, B: 2 });

    it("lands a spell on its casting time, whichever side casts it", () => {
      const quick = fighter("Shaman", "B", { action: "spell", castingTime: 1 });
      const fireball = fighter("Abner", "A", { action: "spell", castingTime: 3 });
      expect(keys([aggro, orc, quick, fireball], info)).toEqual([
        "body:Shaman",
        "body:Aggro",
        "body:Abner",
        "body:Orc",
      ]);
    });

    it("leaves a spell too long for the round until after the last segment", () => {
      const ritual = fighter("Abner", "A", { action: "spell", castingTime: 30 });
      expect(keys([aggro, orc, ritual], info)).toEqual(["body:Aggro", "body:Orc", "body:Abner"]);
      expect(find([ritual], info, "body:Abner").segment).toBe(11);
    });

    it("marks a spell and blows that land on the same segment as together", () => {
      const shaman = fighter("Shaman", "B", { action: "spell", castingTime: 2 });
      const list = [aggro, orc, shaman];
      expect(find(list, info, "body:Shaman").together).toBe(true);
      expect(find(list, info, "body:Aggro").together).toBe(true);
      expect(find(list, info, "body:Orc").together).toBe(false);
    });

    // DMG pp. 66-67: a fireball (3 segments) cast by the side with initiative.
    it("times a weapon against a caster by speed factor less the losing die", () => {
      const abner = fighter("Abner", "A", { action: "spell", castingTime: 3 });
      const against = (speedFactor: number, losing: number) =>
        find([abner, fighter("Orc", "B", { speedFactor })], round({ A: 6, B: losing }), "body:Orc").vsCaster;
      // A sword (5): the spell is first against a losing roll of 1, together on a 2.
      expect([1, 2, 3].map((d) => against(5, d))).toEqual([4, 3, 2]);
      // A dagger (2): the book gives 1, 0, 1, 2 for losing rolls of 1 to 4.
      expect([1, 2, 3, 4].map((d) => against(2, d))).toEqual([1, 0, 1, 2]);
    });

    it("gives no caster timing without a speed factor, a caster, or the initiative lost", () => {
      const abner = fighter("Abner", "A", { action: "spell", castingTime: 3 });
      const sword = { speedFactor: 5 };
      expect(find([abner, orc], info, "body:Orc").vsCaster).toBeNull();
      expect(find([aggro, fighter("Orc", "B", sword)], info, "body:Orc").vsCaster).toBeNull();
      const shaman = fighter("Shaman", "B", { action: "spell", castingTime: 3 });
      expect(find([fighter("Aggro", "A", sword), shaman], info, "body:Aggro").vsCaster).toBeNull();
    });
  });

  describe("tied initiative", () => {
    const info = round({ A: 3, B: 3 });

    it("lands everyone together", () => {
      const list = [fighter("Aggro", "A"), fighter("Orc", "B")];
      expect(steps(list, info).map((s) => [s.key, s.segment, s.together])).toEqual([
        ["body:Aggro", 3, true],
        ["body:Orc", 3, true],
      ]);
    });

    // DMG p. 66: with weapons on both sides, the lower speed factor strikes first.
    it("orders weapons by speed factor", () => {
      const list = [
        fighter("Aggro", "A", { speedFactor: 10 }),
        fighter("Orc", "B", { speedFactor: 5 }),
        fighter("Thief", "A", { speedFactor: 2 }),
        fighter("Wolf", "B"),
      ];
      expect(keys(list, info)).toEqual(["body:Wolf", "body:Thief", "body:Orc", "body:Aggro"]);
    });

    it("uses the speed factor unmodified against a caster", () => {
      const list = [fighter("Abner", "A", { action: "spell", castingTime: 3 }), fighter("Orc", "B", { speedFactor: 5 })];
      expect(find(list, info, "body:Orc").vsCaster).toBe(5);
    });
  });

  // DMG p. 64: Dexterity adjusts the die for that one's missile fire only.
  describe("missile fire and Dexterity", () => {
    const aggro = fighter("Aggro", "A");
    const orc = fighter("Orc", "B");

    it("lets a quick archer on the losing side loose with the winners", () => {
      const archer = fighter("Archer", "B", { action: "missile", reaction: 3 });
      const info = round({ A: 5, B: 2 });
      expect(keys([aggro, orc, archer], info)).toEqual(["body:Aggro", "body:Archer", "body:Orc"]);
      expect(find([aggro, orc, archer], info, "body:Archer").together).toBe(true);
    });

    it("lets a quicker archer shoot before the winners", () => {
      const archer = fighter("Archer", "B", { action: "missile", reaction: 2 });
      expect(keys([aggro, orc, archer], round({ A: 3, B: 2 }))).toEqual(["body:Archer", "body:Aggro", "body:Orc"]);
    });

    it("drops a clumsy archer on the winning side behind the losers", () => {
      const archer = fighter("Archer", "A", { action: "missile", reaction: -2 });
      expect(keys([aggro, orc, archer], round({ A: 3, B: 2 }))).toEqual(["body:Aggro", "body:Orc", "body:Archer"]);
    });

    it("changes nothing when the adjustment does not change who is quicker", () => {
      const archer = fighter("Archer", "B", { action: "missile", reaction: 1 });
      expect(keys([aggro, orc, archer], round({ A: 6, B: 2 }))).toEqual(["body:Aggro", "body:Archer", "body:Orc"]);
    });
  });

  // DMG p. 66: the set weapon takes effect before the charger's attack.
  it("puts a set weapon just before the charge it receives", () => {
    const list = [
      fighter("Boar", "A", { action: "charge" }),
      fighter("Aggro", "A"),
      fighter("Spearman", "B", { action: "set" }),
      fighter("Orc", "B"),
    ];
    expect(keys(list, round({ A: 6, B: 1 }))).toEqual(["body:Aggro", "body:Spearman", "body:Boar", "body:Orc"]);
  });

  it("leaves a set weapon in its own turn when nobody charges", () => {
    const list = [fighter("Aggro", "A"), fighter("Spearman", "B", { action: "set" })];
    expect(keys(list, round({ A: 6, B: 1 }))).toEqual(["body:Aggro", "body:Spearman"]);
  });

  describe("surprise", () => {
    const list = [fighter("Aggro", "A"), fighter("Abner", "A"), fighter("Orc", "B")];
    const surprised: RoundInfo = { round: 1, init: { A: null, B: null }, surprise: surprise(4, 2), surpriseDone: false };

    it("gives the side that is not surprised a pass for every lost segment", () => {
      expect(surprisingSide(surprised)).toBe("A");
      expect(keys(list, surprised)).toEqual(["s1:Abner", "s1:Aggro", "s2:Abner", "s2:Aggro"]);
    });

    it("comes before initiative, even when that is already rolled", () => {
      expect(keys(list, { ...surprised, init: { A: 1, B: 6 } })[0]).toBe("s1:Abner");
    });

    it("gives way to the round once the surprise segments are done", () => {
      const done = { ...surprised, surpriseDone: true };
      expect(surprisingSide(done)).toBeNull();
      expect(keys(list, done)).toEqual([]);
      expect(keys(list, { ...done, init: { A: 1, B: 6 } })).toEqual(["body:Orc", "body:Abner", "body:Aggro"]);
    });

    it("belongs to the first round only", () => {
      expect(surprisingSide({ ...surprised, round: 2 })).toBeNull();
    });
  });
});

describe("steps: missile rates", () => {
  const who = (id: string, side: "A" | "B", more: Partial<Combatant> = {}): Combatant => ({
    ...combatant(id, side),
    action: "melee",
    ...more,
  });
  const round = (init: { A: number; B: number }, n = 1): RoundInfo => ({
    round: n,
    init,
    surprise: surprise(null, null),
    surpriseDone: false,
  });
  const keys = (list: Combatant[], info: RoundInfo) => steps(list, info).map((s) => s.key);
  const aggro = who("Aggro", "A");
  const orc = who("Orc", "B");

  it("looses a bow's two arrows first and last", () => {
    const archer = who("Archer", "B", { action: "missile", shots: "2" });
    expect(keys([aggro, orc, archer], round({ A: 6, B: 1 }))).toEqual([
      "first:Archer",
      "body:Aggro",
      "body:Orc",
      "last:Archer",
    ]);
  });

  it("puts the second of three darts in the middle", () => {
    const thrower = who("Thrower", "A", { action: "missile", shots: "3" });
    expect(keys([thrower, orc], round({ A: 6, B: 1 }))).toEqual([
      "first:Thrower",
      "body:Thrower",
      "body:Orc",
      "last:Thrower",
    ]);
  });

  it("uses the missile rate for missiles and the attack rate for blows", () => {
    const lord = who("Lord", "A", { action: "missile", attacks: "2", shots: "1" });
    expect(keys([lord], round({ A: 6, B: 1 }))).toEqual(["body:Lord"]);
    expect(keys([{ ...lord, action: "melee", shots: "3" }], round({ A: 6, B: 1 }))).toEqual([
      "first:Lord",
      "last:Lord",
    ]);
  });

  it("shoots a heavy crossbow every other round, reloading between", () => {
    const crossbow = who("Crossbow", "A", { action: "missile", shots: "1/2" });
    const shot = (n: number) => steps([crossbow], round({ A: 6, B: 1 }, n))[0];
    expect([1, 2, 3].map((n) => shot(n).idle)).toEqual([false, true, false]);
    expect(shot(2).key).toBe("body:Crossbow");
  });

  // DMG p. 64 again, for shots outside the body of the round.
  it("lets Dexterity reorder first and last shots too", () => {
    const quick = who("Quick", "B", { action: "missile", shots: "2", reaction: 2 });
    const lord = who("Lord", "A", { attacks: "2" });
    // Foes lose 2 to 3, but this archer's adjusted 4 beats the Party's 3.
    expect(keys([lord, quick], round({ A: 3, B: 2 }))).toEqual([
      "first:Quick",
      "first:Lord",
      "last:Quick",
      "last:Lord",
    ]);
    const level = { ...quick, reaction: 1 };
    expect(steps([lord, level], round({ A: 3, B: 2 })).map((s) => s.together)).toEqual([true, true, true, true]);
  });
});

describe("steps: charges", () => {
  const who = (id: string, side: "A" | "B", more: Partial<Combatant> = {}): Combatant => ({
    ...combatant(id, side),
    action: "melee",
    ...more,
  });
  const info: RoundInfo = { round: 1, init: { A: 6, B: 1 }, surprise: surprise(null, null), surpriseDone: false };
  const keys = (list: Combatant[]) => steps(list, info).map((s) => s.key);
  const orc = who("Orc", "B");

  it("gives a charger with two routines a last strike after the charge", () => {
    const lord = who("Lord", "A", { action: "charge", attacks: "2" });
    expect(keys([lord, who("Aggro", "A"), orc])).toEqual(["body:Aggro", "body:Lord", "body:Orc", "last:Lord"]);
  });

  it("brings a hasted charger in first", () => {
    const lord = who("Lord", "B", { action: "charge", speed: "hasted" });
    expect(keys([lord, who("Aggro", "A")])).toEqual(["first:Lord", "body:Aggro", "last:Lord"]);
  });

  it("still sets a weapon ahead of the charge, not of the charger's last strike", () => {
    const lord = who("Lord", "A", { action: "charge", attacks: "2" });
    const spear = who("Spearman", "B", { action: "set" });
    expect(keys([lord, spear])).toEqual(["body:Spearman", "body:Lord", "last:Lord"]);
  });
});

describe("steps: spells that are long or lost", () => {
  const caster = (more: Partial<Combatant> = {}): Combatant => ({
    ...combatant("Abner", "A"),
    action: "spell",
    note: "Wall of fog",
    castingTime: 3,
    ...more,
  });
  const info: RoundInfo = { round: 1, init: { A: 6, B: 1 }, surprise: surprise(null, null), surpriseDone: false };
  const orc: Combatant = { ...combatant("Orc", "B"), action: "melee", speedFactor: 5 };

  it("says whether a spell lands this round, is still being cast, or is lost", () => {
    const state = (c: Combatant) => steps([c], info)[0].spell;
    expect(state(caster())).toBe("lands");
    expect(state(caster({ castingTime: 10 }))).toBe("lands");
    expect(state(caster({ castingTime: 15 }))).toBe("casting");
    expect(state(caster({ spoiled: true }))).toBe("lost");
    expect(steps([orc], info)[0].spell).toBeNull();
  });

  it("stops timing blows against a spell that is already lost", () => {
    const vs = (c: Combatant) => steps([c, orc], info).find((s) => s.id === "Orc")!.vsCaster;
    expect(vs(caster())).toBe(4);
    expect(vs(caster({ spoiled: true }))).toBeNull();
  });

  it("carries a spell still being cast into the next round, ten segments shorter", () => {
    expect(carriedOver(caster({ castingTime: 15 }), 10)).toEqual({
      action: "spell",
      note: "Wall of fog",
      castingTime: 5,
      spoiled: false,
    });
  });

  it("carries nothing else over", () => {
    expect(carriedOver(caster({ castingTime: 10 }), 10)).toEqual(NOTHING_DECLARED);
    expect(carriedOver(caster({ castingTime: 15, spoiled: true }), 10)).toEqual(NOTHING_DECLARED);
    expect(carriedOver(caster({ castingTime: null }), 10)).toEqual(NOTHING_DECLARED);
    expect(carriedOver(orc, 10)).toEqual(NOTHING_DECLARED);
  });
});

// DMG p. 66: on tied dice the faster of two weapons may strike more than once.
describe("steps: a much faster weapon on tied dice", () => {
  const armed = (id: string, side: "A" | "B", speedFactor: number | null): Combatant => ({
    ...combatant(id, side),
    action: "melee",
    speedFactor,
  });
  const tied: RoundInfo = { round: 1, init: { A: 3, B: 3 }, surprise: surprise(null, null), surpriseDone: false };
  const extra = (list: Combatant[], id: string, info = tied) => {
    const s = steps(list, info).find((x) => x.id === id)!;
    return [s.twiceVs, s.thriceVs];
  };

  it("strikes twice first when the other weapon is slower by twice its factor", () => {
    // A dagger (2) against a long sword (5): the difference of 3 is under twice 2.
    expect(extra([armed("Thief", "A", 2), armed("Orc", "B", 5)], "Thief")).toEqual([null, null]);
    // Against a factor of 6 the difference of 4 is twice 2.
    expect(extra([armed("Thief", "A", 2), armed("Orc", "B", 6)], "Thief")).toEqual([6, null]);
  });

  it("needs a difference of only 5 for heavier weapons", () => {
    expect(extra([armed("Aggro", "A", 4), armed("Orc", "B", 9)], "Aggro")).toEqual([9, null]);
    expect(extra([armed("Aggro", "A", 4), armed("Orc", "B", 8)], "Aggro")).toEqual([null, null]);
  });

  it("adds a third blow at a difference of 10", () => {
    // Fist (1) against a pike (13).
    expect(extra([armed("Monk", "A", 1), armed("Pikeman", "B", 13)], "Monk")).toEqual([3, 11]);
  });

  it("gives the slower weapon nothing, and nothing without a factor on both sides", () => {
    const list = [armed("Thief", "A", 2), armed("Orc", "B", 6), armed("Wolf", "B", null)];
    expect(extra(list, "Orc")).toEqual([null, null]);
    expect(extra(list, "Wolf")).toEqual([null, null]);
    expect(extra([armed("Thief", "A", 2), armed("Wolf", "B", null)], "Thief")).toEqual([null, null]);
  });

  it("applies only when the dice are tied", () => {
    const list = [armed("Thief", "A", 2), armed("Orc", "B", 6)];
    expect(extra(list, "Thief", { ...tied, init: { A: 4, B: 3 } })).toEqual([null, null]);
  });
});

describe("steps: what a surprise segment allows", () => {
  const who = (id: string, side: "A" | "B", more: Partial<Combatant> = {}): Combatant => ({
    ...combatant(id, side),
    ...more,
  });
  // The Foes are surprised for three segments.
  const info: RoundInfo = { round: 1, init: { A: null, B: null }, surprise: surprise(5, 3, 2, 3), surpriseDone: false };
  const turns = (list: Combatant[], id: string) => steps(list, info).filter((s) => s.id === id);

  // DMG p. 62: blows as if each segment were a whole round.
  it("counts a whole round of attack routines in every segment", () => {
    const lord = who("Lord", "A", { action: "melee", attacks: "3/2" });
    expect(turns([lord], "Lord").map((s) => s.count)).toEqual([2, 1, 2]);
  });

  // DMG p. 62: ready missiles at three times the normal rate.
  it("looses ready missiles at three times their rate", () => {
    const archer = who("Archer", "A", { action: "missile", shots: "2" });
    const crossbow = who("Crossbow", "A", { action: "missile", shots: "1/2" });
    expect(turns([archer], "Archer").map((s) => s.count)).toEqual([6, 6, 6]);
    expect(turns([crossbow], "Crossbow").map((s) => s.count)).toEqual([2, 1, 2]);
  });

  // DMG p. 61: only one-segment spells go off at once; others are begun.
  it("shows a spell being cast until the segment it lands on", () => {
    const quick = who("Quick", "A", { action: "spell", castingTime: 1 });
    const slow = who("Slow", "A", { action: "spell", castingTime: 3 });
    const long = who("Long", "A", { action: "spell", castingTime: 5 });
    expect(turns([quick], "Quick").map((s) => s.spell)).toEqual(["lands", null, null]);
    expect(turns([slow], "Slow").map((s) => s.spell)).toEqual(["casting", "casting", "lands"]);
    expect(turns([long], "Long").map((s) => s.spell)).toEqual(["casting", "casting", "casting"]);
  });

  // DMG p. 62: a Dexterity bonus negates that many segments for the individual.
  it("lets one of the surprised act once their own surprise is over", () => {
    const aggro = who("Aggro", "A", { action: "melee" });
    const nimble = who("Nimble", "B", { action: "melee", reaction: 2 });
    const orc = who("Orc", "B", { action: "melee" });
    const clumsy = who("Clumsy", "B", { action: "melee", reaction: -1 });
    expect(steps([aggro, nimble, orc, clumsy], info).map((s) => s.key)).toEqual([
      "s1:Aggro",
      "s2:Aggro",
      "s2:Nimble",
      "s3:Aggro",
      "s3:Nimble",
    ]);
  });

  it("counts a freed combatant's turns from their own first segment", () => {
    const nimble = who("Nimble", "B", { action: "spell", castingTime: 2, reaction: 2 });
    expect(turns([nimble], "Nimble").map((s) => [s.segment, s.spell])).toEqual([
      [2, "casting"],
      [3, "lands"],
    ]);
  });

  describe("when the surprise ends", () => {
    it("shortens a spell still being cast and clears one already cast", () => {
      const done = who("Done", "A", { action: "spell", castingTime: 3, note: "Sleep" });
      const long = who("Long", "A", { action: "spell", castingTime: 5, note: "Web" });
      expect(afterSurprise([done, long], info.surprise)).toEqual([
        { id: "Done", declared: NOTHING_DECLARED },
        { id: "Long", declared: { action: "spell", note: "Web", castingTime: 2, spoiled: false } },
      ]);
    });

    it("leaves other declarations, and casters who never had a free segment, alone", () => {
      const aggro = who("Aggro", "A", { action: "melee" });
      const shaman = who("Shaman", "B", { action: "spell", castingTime: 3 });
      const unknown = who("Unknown", "A", { action: "spell" });
      expect(afterSurprise([aggro, shaman, unknown], info.surprise)).toEqual([]);
    });

    it("counts only the segments a freed caster had", () => {
      const nimble = who("Nimble", "B", { action: "spell", castingTime: 4, reaction: 1 });
      expect(afterSurprise([nimble], info.surprise)).toEqual([
        { id: "Nimble", declared: { action: "spell", note: "", castingTime: 3, spoiled: false } },
      ]);
    });
  });
});

describe("step", () => {
  const order = ["a", "b", "c"];

  it("starts at the first combatant", () => {
    expect(step(order, null, 1)).toBe("a");
  });

  it("ends the round after the last", () => {
    expect(step(order, "b", 1)).toBe("c");
    expect(step(order, "c", 1)).toBe("end");
  });

  it("steps back, and out of the order before the first", () => {
    expect(step(order, "b", -1)).toBe("a");
    expect(step(order, "a", -1)).toBeNull();
  });

  it("has nowhere to go in an empty order", () => {
    expect(step([], null, 1)).toBeNull();
  });
});

describe("successor", () => {
  it("hands on to whoever was due next", () => {
    expect(successor(["a", "b", "c"], "b", ["a", "c"])).toBe("c");
  });

  it("falls back to the one before when nobody is left to act", () => {
    expect(successor(["a", "b", "c"], "c", ["a", "b"])).toBe("b");
  });

  it("gives nobody when the order is empty", () => {
    expect(successor(["a"], "a", [])).toBeNull();
  });
});

describe("what a declaration takes", () => {
  it("asks for a note with spells, devices and other actions", () => {
    expect(["spell", "device", "other"].every((a) => takesNote(a as ActionKey))).toBe(true);
    expect(takesNote("melee")).toBe(false);
    expect(takesNote(null)).toBe(false);
  });

  it("asks for a casting time with spells only", () => {
    expect(takesCastingTime("spell")).toBe(true);
    expect(takesCastingTime("device")).toBe(false);
  });
});
