import { describe, expect, it } from "vitest";
import {
  ActionKey,
  AttackRate,
  Combatant,
  RoundInfo,
  Speed,
  Surprise,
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
    attacks: "1",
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
      expect(keys(list, round({ A: 6, B: 1 }))).toEqual(["first:Archer", "body:Aggro", "body:Mage"]);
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
