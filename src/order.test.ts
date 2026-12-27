import { describe, expect, it } from "vitest";
import {
  ActionKey,
  AttackRate,
  Combatant,
  Speed,
  Surprise,
  individualLostSegments,
  lostSegments,
  routinesInRound,
  sideOrder,
  step,
  successor,
  takesCastingTime,
  takesNote,
  turnOrder,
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

describe("turnOrder", () => {
  const everyone = [
    combatant("Orc 10", "B"),
    combatant("Orc 2", "B"),
    combatant("Cleric", "A"),
    combatant("Aggro", "A"),
  ];
  const ids = (init: { A: number | null; B: number | null }) =>
    turnOrder(everyone, init).map((c) => c.id);

  it("runs the side with initiative first, each side by name", () => {
    expect(ids({ A: 1, B: 4 })).toEqual(["Orc 2", "Orc 10", "Aggro", "Cleric"]);
    expect(ids({ A: 4, B: 1 })).toEqual(["Aggro", "Cleric", "Orc 2", "Orc 10"]);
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
