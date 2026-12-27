import OBR from "@owlbear-rodeo/sdk";
import {
  ArrowLeftRight,
  ArrowUpFromLine,
  Ban,
  BowArrow,
  ChevronLeft,
  ChevronRight,
  Cross,
  Dices,
  DoorOpen,
  Equal,
  Flag,
  Footprints,
  Hand,
  HandGrab,
  LucideIcon,
  MessageCircle,
  Plus,
  Rabbit,
  RotateCcw,
  SlidersHorizontal,
  Snail,
  Sparkles,
  Sword,
  Trash2,
  Wand,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  CASTING_TIME_MAX,
  CombatState,
  Declaration,
  EMPTY_STATE,
  NOTE_MAX_LENGTH,
  NO_DECLARATION,
  PLAYER_SIDE,
  SIDE_NAMES,
  Traits,
  patchCombatants,
  removeCombatants,
  requestDeclaration,
  rollD6,
  selectOnMap,
  setSide,
  useBackgroundStatus,
  useCombat,
  writeDeclarations,
  writeState,
} from "./obr";
import {
  ACTIONS,
  ATTACK_RATES,
  ActionKey,
  AttackRate,
  Combatant,
  MISSILE_RATES,
  MissileRate,
  SEGMENTS_PER_ROUND,
  SPEEDS,
  Side,
  Speed,
  Step,
  afterSurprise,
  carriedOver,
  individualLostSegments,
  lostSegments,
  rosterSide,
  sideOrder,
  step,
  steps,
  surprisingSide,
  takesCastingTime,
  takesNote,
} from "./order";

const MAX_HEIGHT = 720;
/** Room to leave for Owlbear's toolbar above the popover and a margin below. */
const VIEWPORT_MARGIN = 110;

interface ActionInfo {
  label: string;
  icon: LucideIcon;
  /** Shown with a small footprint: the action is made on the move. */
  moving?: boolean;
  /** What to ask for when the action takes a note. */
  notePrompt?: string;
}

const ACTION_INFO: Record<ActionKey, ActionInfo> = {
  flee: { label: "Flee or avoid", icon: DoorOpen },
  parley: { label: "Parley", icon: MessageCircle },
  missile: { label: "Missile", icon: BowArrow },
  device: { label: "Magical device", icon: Wand, notePrompt: "Device being used" },
  spell: { label: "Cast a spell", icon: Sparkles, notePrompt: "Spell being cast" },
  turn: { label: "Turn undead", icon: Cross },
  close: { label: "Close to striking range", icon: Footprints },
  charge: { label: "Charge", icon: Sword, moving: true },
  set: { label: "Set weapon against a charge", icon: ArrowUpFromLine },
  melee: { label: "Melee", icon: Sword },
  grapple: { label: "Grapple or hold", icon: HandGrab },
  other: { label: "Other action", icon: Hand, notePrompt: "Action being taken" },
};

function ActionIcon({ action }: { action: ActionKey }) {
  const { icon: Icon, moving } = ACTION_INFO[action];
  return (
    <span className="action-icon">
      <Icon size={16} />
      {moving && <Footprints size={10} className="moving-mark" />}
    </span>
  );
}

const segments = (count: number) => `${count} segment${count === 1 ? "" : "s"}`;

/** What a declaration amounts to, for tooltips. */
function describeDeclaration(combatant: Combatant): string {
  if (!combatant.action) return "No action declared";
  const { label } = ACTION_INFO[combatant.action];
  const timed = combatant.castingTime === null ? label : `${label}, ${segments(combatant.castingTime)}`;
  return combatant.spoiled ? `${timed}: interrupted and lost` : timed;
}

/** A line of free text on a declaration, saved on blur or Enter. */
function NoteInput(props: { value: string; placeholder: string; onCommit: (text: string) => void }) {
  return (
    <input
      // Remount when the stored text changes so the field shows it.
      key={props.value}
      className="note-input"
      defaultValue={props.value}
      maxLength={NOTE_MAX_LENGTH}
      placeholder={props.placeholder}
      onBlur={(event) => {
        const text = event.target.value.trim();
        if (text !== props.value) props.onCommit(text);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

/**
 * An optional whole number. Saved on blur or Enter rather than per keystroke,
 * so a half-typed number is never written to the token.
 */
function NumberField(props: {
  value: number | null;
  min: number;
  max: number;
  placeholder: string;
  title: string;
  className?: string;
  onCommit: (value: number | null) => void;
}) {
  return (
    <input
      key={props.value ?? "none"}
      className={props.className}
      type="number"
      min={props.min}
      max={props.max}
      defaultValue={props.value ?? ""}
      placeholder={props.placeholder}
      title={props.title}
      onBlur={(event) => {
        const parsed = parseInt(event.target.value, 10);
        const next = parsed >= props.min && parsed <= props.max ? parsed : null;
        if (next !== props.value) props.onCommit(next);
        // Put back what is stored when the entry was not a usable number.
        else event.target.value = props.value === null ? "" : String(props.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

/** When a step comes in the round, in a word or two, with the rule behind it. */
function describeStep(step: Step): { text: string; title: string } {
  switch (step.phase) {
    case "surprise":
      return {
        text: `Surprise ${step.segment}`,
        title: `Surprise segment ${step.segment}: acts freely while the other side stands surprised`,
      };
    case "first":
      return { text: "First", title: "Strikes first: more than one attack or missile this round, or hasted" };
    case "last":
      return { text: "Last", title: "Strikes last: the second of this round's attacks or missiles" };
    case "slowed":
      return step.idle
        ? { text: "No attack", title: "Slowed: no attack falls in this round" }
        : { text: "Slowed", title: "Slowed: always strikes last" };
    case "body":
      if (step.idle) return { text: "Reloading", title: "No missile is loosed this round" };
      return step.spell === "casting"
        ? { text: "Casting", title: "Still casting when this round ends: the spell carries into the next" }
        : { text: `Seg ${step.segment}`, title: `Lands on segment ${step.segment} of the round` };
  }
}

/** Anything more to say about a step: a spell's progress, or how many blows it covers. */
function describeStepExtra(step: Step, action: ActionKey | null): { text: string; title: string } | null {
  if (step.spell === "lost") return { text: "Lost", title: "The spell was interrupted and is lost" };
  if (step.phase !== "surprise") return null;
  if (step.spell === "casting") return { text: "Casting", title: "The spell is begun but not yet finished" };
  if (step.spell === "lands") return { text: "Lands", title: "The spell takes effect in this segment" };
  if (step.idle) return { text: "No attack", title: "No attack falls in this segment" };
  if (step.count > 1) {
    return action === "missile"
      ? { text: `×${step.count}`, title: `${step.count} missiles: three times the usual rate, if they were ready` }
      : { text: `×${step.count}`, title: `${step.count} attack routines: each surprise segment counts as a whole round` };
  }
  return null;
}

const SPEED_LABELS: Record<Speed, string> = { normal: "Normal", hasted: "Hasted", slowed: "Slowed" };
const SPEED_FACTOR_MAX = 20;
/** Dexterity reaction adjustments, best first as the PHB table runs. */
const REACTIONS = [3, 2, 1, 0, -1, -2, -3];
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
/** Highest die that surprises a side: 2 normally, 1 with a ranger, more against the stealthy. */
const SURPRISED_ON = [1, 2, 3, 4, 5];

/**
 * Keeps the Owlbear popover as tall as its content, but never taller than the
 * window can show: past that point the page inside the popover scrolls.
 */
function useAutoHeight() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(async ([entry]) => {
      const content = Math.ceil(entry.borderBoxSize[0].blockSize) + 1;
      const available = (await OBR.viewport.getHeight()) - VIEWPORT_MARGIN;
      OBR.action.setHeight(Math.max(200, Math.min(content, MAX_HEIGHT, available)));
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return ref;
}

/** A d6 the referee can type or roll. An empty box means not rolled. */
function DieInput(props: {
  value: number | null;
  disabled?: boolean;
  title: string;
  rollTitle: string;
  onChange: (value: number | null) => void;
}) {
  return (
    <>
      <input
        type="number"
        min={1}
        max={6}
        value={props.value ?? ""}
        placeholder="d6"
        disabled={props.disabled}
        title={props.title}
        onChange={(event) => {
          const value = parseInt(event.target.value, 10);
          props.onChange(value >= 1 && value <= 6 ? value : null);
        }}
      />
      <button
        onClick={() => props.onChange(rollD6())}
        disabled={props.disabled}
        title={props.rollTitle}
      >
        <Dices size={14} />
      </button>
    </>
  );
}

/** How long a confirmation ignores clicks, so a double-click cannot confirm it. */
const CONFIRM_ARM_MS = 500;
/** How long a confirmation stays up before reverting to its icon. */
const CONFIRM_TIMEOUT_MS = 4000;
/** "end" keeps the Party for the next fight; "clear" removes everyone. */
type ConfirmKind = "end" | "clear";

export function App() {
  const { sceneReady, combatants, state, isGM, selection } = useCombat();
  const [pickerOpenId, setPickerOpenId] = useState<string | null>(null);
  const [traitsOpenId, setTraitsOpenId] = useState<string | null>(null);
  /** Which confirmation is showing and since when, or null while none is. */
  const [confirm, setConfirm] = useState<{ kind: ConfirmKind; since: number } | null>(null);
  const rootRef = useAutoHeight();
  const background = useBackgroundStatus();

  // Disarm on a timer, not on blur: Safari and Firefox on macOS do not focus
  // a clicked button, so blur would never fire there.
  useEffect(() => {
    if (confirm === null) return;
    const timer = setTimeout(() => setConfirm(null), CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [confirm]);

  const { sides, tie } = sideOrder(state.init);
  const bothRolled = state.init.A !== null && state.init.B !== null;
  // The referee declares for the opposition in secret, so players only see the
  // other side's declarations once both sides have rolled and the round is set.
  const revealAll = isGM || bothRolled;
  const canSee = (side: Side) => revealAll || side === PLAYER_SIDE;
  const canEdit = (side: Side) => isGM || side === PLAYER_SIDE;
  const visible = (isGM ? combatants : combatants.filter((c) => c.visible)).map((c) =>
    canSee(c.side) ? c : { ...c, ...NO_DECLARATION },
  );
  const sequence = steps(visible, state);
  const order = sequence.map((s) => s.key);
  const activeIndex = state.activeStep ? order.indexOf(state.activeStep) : -1;
  /** The referee has pressed Start: the order is set and initiative is locked. */
  const started = state.activeStep !== null;
  /** The side acting freely while the other is surprised, until that is played out. */
  const surpriseSide = surprisingSide(state);
  /** Surprise belongs to the opening of the encounter only. */
  const lost =
    state.round === 1 && !state.surpriseDone ? lostSegments(state.surprise) : { A: 0, B: 0 };

  const update = (patch: Partial<CombatState>) => writeState({ ...state, ...patch });

  const startNewRound = async () => {
    // Actions are declared and initiative rolled afresh every round. Only a
    // spell still being cast carries on.
    await writeDeclarations(
      combatants.map((c) => ({ id: c.id, declared: carriedOver(c, SEGMENTS_PER_ROUND) })),
    );
    await writeState({ ...EMPTY_STATE, round: state.round + 1 });
  };

  /** Surprise ends the opening, not the round: initiative is still to come. */
  const endSurprise = async () => {
    // Declarations first: they do not move anyone in the surprise order, so
    // the background page has nothing to hand on in between.
    const changed = afterSurprise(combatants, state.surprise);
    if (changed.length > 0) await writeDeclarations(changed);
    await update({ surpriseDone: true, activeStep: null, activeId: null });
  };

  const stepBy = (direction: 1 | -1) => {
    const next = step(order, state.activeStep, direction);
    if (next === "end") return surpriseSide ? endSurprise() : startNewRound();
    // The ring marks the active token. Selecting it too would pop up Owlbear's
    // token controls on every step.
    const activeId = sequence.find((s) => s.key === next)?.id ?? null;
    return update({ activeStep: next, activeId });
  };

  /** True once the showing confirmation has been up long enough to accept a click. */
  const takeConfirm = () => {
    if (confirm === null || Date.now() - confirm.since < CONFIRM_ARM_MS) return false;
    setConfirm(null);
    return true;
  };

  /** The fight is over: Foes go, the Party stays ready for the next one. */
  const endCombat = async () => {
    if (!takeConfirm()) return;
    const idsWhere = (keep: (c: Combatant) => boolean) => combatants.filter(keep).map((c) => c.id);
    // State first: once nobody is active, the background page has no turn to
    // hand on and will not write over this reset.
    await writeState(EMPTY_STATE);
    await removeCombatants(idsWhere((c) => c.side !== PLAYER_SIDE));
    await patchCombatants(idsWhere((c) => c.side === PLAYER_SIDE), NO_DECLARATION);
  };

  const clearAll = async () => {
    if (!takeConfirm()) return;
    // State first, for the same reason as endCombat.
    await writeState(EMPTY_STATE);
    await removeCombatants(combatants.map((c) => c.id));
  };

  const declare = (combatant: Combatant, declaration: Declaration) => {
    // Declaring on a token that is part of the map selection applies to every
    // selected combatant on that side, so a pack of monsters takes one click.
    const group = selection.includes(combatant.id)
      ? visible.filter((c) => c.side === combatant.side && selection.includes(c.id))
      : [combatant];
    // A typed note or casting time only goes to group members whose own
    // declaration takes one.
    const fits = (c: Combatant) =>
      c === combatant ||
      ((!declaration.note || takesNote(c.action)) &&
        (declaration.castingTime == null || takesCastingTime(c.action)) &&
        (!declaration.spoiled || takesCastingTime(c.action)));
    const ids = group.filter(fits).map((c) => c.id);
    if (isGM) patchCombatants(ids, declaration);
    else requestDeclaration(ids, declaration);
  };

  /** Referee only. Like a declaration, it covers the map selection on that side. */
  const setTraits = (combatant: Combatant, traits: Partial<Traits>) => {
    const group = selection.includes(combatant.id)
      ? combatants.filter((c) => c.side === combatant.side && selection.includes(c.id))
      : [combatant];
    patchCombatants(group.map((c) => c.id), traits);
  };

  const declareAction = (combatant: Combatant, action: ActionKey) => {
    const next = combatant.action === action ? null : action;
    // The note and casting time describe the old action, so they go with it.
    declare(combatant, { action: next, note: "", castingTime: null, spoiled: false });
    // Stay open when there is more to fill in.
    if (!takesNote(next)) setPickerOpenId(null);
  };

  if (!sceneReady) {
    return (
      <div ref={rootRef} className="app">
        <p className="notice">Open a scene to track combat.</p>
      </div>
    );
  }

  /** A roster row, or with a step one turn of the running order. */
  const renderRow = (combatant: Combatant, turn?: Step) => {
    const ownLost = individualLostSegments(lost[combatant.side], combatant.reaction);
    const editable = canEdit(combatant.side);
    // A combatant can have several turns in the order; each row opens on its own.
    const rowKey = turn?.key ?? combatant.id;
    // Everyone declares before initiative is rolled, so every picker is open.
    // Once that is done, or play has started, the badge shows instead and
    // opens or closes its row's picker.
    const settled = bothRolled || started;
    const pickerOpen = pickerOpenId === rowKey;
    const traitsOpen = traitsOpenId === rowKey;
    const showPicker = editable && (!settled || pickerOpen);
    const when = turn && describeStep(turn);
    const extra = turn && describeStepExtra(turn, combatant.action);
    // The rate that matters for what is declared: missiles, or blows.
    const rate = combatant.action === "missile" ? combatant.shots : combatant.attacks;
    return (
      <li
        key={rowKey}
        className={[
          "row",
          `side-${combatant.side}`,
          turn && turn.key === state.activeStep ? "active" : "",
          selection.includes(combatant.id) ? "selected" : "",
          combatant.visible ? "" : "hidden-token",
        ].join(" ")}
      >
        <button className="who" onClick={() => selectOnMap(combatant.id)} title="Select on map">
          {combatant.imageUrl ? <img src={combatant.imageUrl} alt="" /> : <span className="no-img" />}
          <span className="name">{combatant.name}</span>
          {combatant.note && <span className="note">{combatant.note}</span>}
        </button>
        {turn && when && (
          <span
            className="when"
            title={when.title + (turn.together ? ". At the same moment as the other side's actions here" : "")}
          >
            {when.text}
            {turn.together && <Equal size={10} />}
          </span>
        )}
        {extra && (
          <span className="when" title={extra.title}>
            {extra.text}
          </span>
        )}
        {turn && turn.twiceVs !== null && (
          <span
            className="when"
            title={`Tied dice: this weapon strikes twice before any opposing weapon with a speed factor of ${turn.twiceVs} or more`}
          >
            ×2 v {turn.twiceVs}+
          </span>
        )}
        {turn && turn.thriceVs !== null && (
          <span
            className="when"
            title={`Tied dice: twice before, and a third time together with, any opposing weapon with a speed factor of ${turn.thriceVs} or more`}
          >
            ×3 v {turn.thriceVs}+
          </span>
        )}
        {turn && turn.vsCaster !== null && (
          <span
            className="when"
            title={`Aimed at a spell caster, this blow lands on segment ${turn.vsCaster}: the weapon's speed factor against the initiative dice`}
          >
            <Sparkles size={10} />
            {turn.vsCaster}
          </span>
        )}
        {(!showPicker || settled) && canSee(combatant.side) && (
          <button
            className={["badge", pickerOpen ? "open" : "", combatant.spoiled ? "spoiled" : ""].join(" ")}
            disabled={!editable}
            onClick={() => setPickerOpenId(pickerOpen ? null : rowKey)}
            title={describeDeclaration(combatant)}
          >
            {combatant.action ? <ActionIcon action={combatant.action} /> : "–"}
            {combatant.castingTime !== null && <span className="cast">{combatant.castingTime}</span>}
          </button>
        )}
        {ownLost !== lost[combatant.side] && (
          <span className="chip on" title="Surprise after this combatant's Dexterity adjustment">
            {ownLost === 0 ? "Not surprised" : segments(ownLost)}
          </span>
        )}
        {combatant.speed === "hasted" && (
          <span className="trait" title="Hasted: double movement and attacks">
            <Rabbit size={14} />
          </span>
        )}
        {combatant.speed === "slowed" && (
          <span className="trait" title="Slowed: half movement and attacks">
            <Snail size={14} />
          </span>
        )}
        {isGM && rate !== "1" && (
          <span
            className="trait"
            title={combatant.action === "missile" ? "Missiles per round" : "Attack routines per round"}
          >
            {rate}
          </span>
        )}
        {isGM && (
          <span className="row-tools">
            <button
              className={traitsOpen ? "open" : ""}
              onClick={() => setTraitsOpenId(traitsOpen ? null : rowKey)}
              title="Attack and missile rates, speed, weapon speed factor and Dexterity reaction"
            >
              <SlidersHorizontal size={14} />
            </button>
            <button
              onClick={() => setSide([combatant.id], combatant.side === "A" ? "B" : "A")}
              title={`Move to ${SIDE_NAMES[combatant.side === "A" ? "B" : "A"]}`}
            >
              <ArrowLeftRight size={14} />
            </button>
            <button onClick={() => removeCombatants([combatant.id])} title="Remove from combat">
              <X size={14} />
            </button>
          </span>
        )}
        {showPicker && (
          <div className="picker">
            {ACTIONS.map((action) => (
              <button
                key={action}
                className={combatant.action === action ? "chosen" : ""}
                onClick={() => declareAction(combatant, action)}
                title={ACTION_INFO[action].label}
              >
                <ActionIcon action={action} />
              </button>
            ))}
            {(takesNote(combatant.action) || takesCastingTime(combatant.action)) && (
              <div className="details">
                {takesCastingTime(combatant.action) && (
                  <NumberField
                    className="casting-time"
                    value={combatant.castingTime}
                    min={1}
                    max={CASTING_TIME_MAX}
                    placeholder="seg"
                    title="Casting time in segments"
                    onCommit={(castingTime) => declare(combatant, { castingTime })}
                  />
                )}
                {takesNote(combatant.action) && (
                  <NoteInput
                    value={combatant.note}
                    placeholder={ACTION_INFO[combatant.action!].notePrompt ?? ""}
                    onCommit={(note) => declare(combatant, { note })}
                  />
                )}
                {isGM && takesCastingTime(combatant.action) && (
                  <button
                    className={combatant.spoiled ? "chosen" : ""}
                    title="Interrupted: the caster was hit before the spell was finished, and it is lost"
                    onClick={() => declare(combatant, { spoiled: !combatant.spoiled })}
                  >
                    <Ban size={14} />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {isGM && traitsOpen && (
          <div className="traits">
            <label title="Attack routines per round">
              Atk
              <select
                value={combatant.attacks}
                onChange={(event) => setTraits(combatant, { attacks: event.target.value as AttackRate })}
              >
                {ATTACK_RATES.map((rate) => (
                  <option key={rate}>{rate}</option>
                ))}
              </select>
            </label>
            <label title="Missiles per round: bows 2, darts 3, a heavy crossbow 1/2">
              Shots
              <select
                value={combatant.shots}
                onChange={(event) => setTraits(combatant, { shots: event.target.value as MissileRate })}
              >
                {MISSILE_RATES.map((rate) => (
                  <option key={rate}>{rate}</option>
                ))}
              </select>
            </label>
            {/* No caption: the choices name themselves, and the line is full. */}
            <label title="Hasted doubles movement and attacks; slowed halves them">
              <select
                value={combatant.speed}
                onChange={(event) => setTraits(combatant, { speed: event.target.value as Speed })}
              >
                {SPEEDS.map((speed) => (
                  <option key={speed} value={speed}>
                    {SPEED_LABELS[speed]}
                  </option>
                ))}
              </select>
            </label>
            <label title="Weapon speed factor: decides tied initiative and attacks on spell casters">
              SF
              <NumberField
                value={combatant.speedFactor}
                min={0}
                max={SPEED_FACTOR_MAX}
                placeholder="SF"
                title="Weapon speed factor (leave empty for natural weapons)"
                onCommit={(speedFactor) => setTraits(combatant, { speedFactor })}
              />
            </label>
            <label title="Dexterity reaction and attacking adjustment: shifts this one's surprise and missile fire">
              Dex
              <select
                value={combatant.reaction}
                onChange={(event) => setTraits(combatant, { reaction: Number(event.target.value) })}
              >
                {REACTIONS.map((reaction) => (
                  <option key={reaction} value={reaction}>
                    {signed(reaction)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </li>
    );
  };

  const renderSide = (side: Side, position: number) => {
    const members = rosterSide(visible, side);
    const addable = selection.filter((id) => !members.some((c) => c.id === id));
    const roll = state.init[side];
    return (
      <section key={side} className={`side side-${side}`}>
        <header>
          <h2>{SIDE_NAMES[side]}</h2>
          {bothRolled && <span className="rank">{tie ? "tie" : position === 0 ? "1st" : "2nd"}</span>}
          {lost[side] > 0 && (
            <span className="chip on" title="Surprised: inactive for this long at the start">
              Surprised {segments(lost[side])}
            </span>
          )}
          <span className="spacer" />
          {isGM ? (
            <>
              <button
                onClick={() => setSide(addable, side)}
                disabled={addable.length === 0}
                title={`Add selected tokens to ${SIDE_NAMES[side]}`}
              >
                <Plus size={14} />
              </button>
              <DieInput
                value={roll}
                disabled={started}
                title={started ? "Initiative is locked once the round has started" : "Initiative (type a roll or use the dice)"}
                rollTitle={`Roll initiative for ${SIDE_NAMES[side]}`}
                onChange={(value) => update({ init: { ...state.init, [side]: value } })}
              />
            </>
          ) : (
            <span className="roll">{roll ?? "–"}</span>
          )}
        </header>
        {!started &&
          (members.length > 0 ? (
            <ul>{members.map((member) => renderRow(member))}</ul>
          ) : (
            <p className="empty">{isGM ? "Select tokens on the map, then press +" : "No combatants"}</p>
          ))}
      </section>
    );
  };

  const atEnd = activeIndex !== -1 && activeIndex === order.length - 1;
  const advanceLabel = !started
    ? surpriseSide ? "Start surprise" : "Start"
    : !atEnd ? "Next" : surpriseSide ? "End surprise" : "End round";
  // Surprise is played before any initiative; the round itself needs both rolls.
  const startBlocked = !started && !surpriseSide && !bothRolled;
  const byId = new Map(visible.map((c) => [c.id, c]));

  return (
    <div ref={rootRef} className="app">
      <div className="topbar">
        <strong>Round {state.round}</strong>
        <span className="spacer" />
        {isGM && (
          <button
            className="text"
            onClick={() => update({ init: { A: rollD6(), B: rollD6() } })}
            disabled={started}
          >
            <Dices size={14} /> Roll both
          </button>
        )}
      </div>
      {isGM && background.state === "missing" && (
        <p className="problem">
          The tracker's background page is not answering, so the turn ring and player
          declarations will not work. Reload Owlbear Rodeo; if this stays, tell the developer.
        </p>
      )}
      {isGM && background.state === "running" && background.markerProblem && (
        <p className="problem">{background.markerProblem}</p>
      )}
      {isGM && state.round === 1 && !started && !state.surpriseDone && (
        <div className="surprise">
          <span title="Roll a d6 for each side that could be surprised, and set the roll that surprises it">
            Surprise
          </span>
          <span className="spacer" />
          {(["A", "B"] as const).map((side) => (
            <span key={side} className={`side-${side} surprise-roll`}>
              {SIDE_NAMES[side]}
              <select
                value={state.surprise[side].on}
                title={`${SIDE_NAMES[side]} is surprised on this roll: 1–2 normally, only 1 with a ranger`}
                onChange={(event) =>
                  update({
                    surprise: {
                      ...state.surprise,
                      [side]: { ...state.surprise[side], on: Number(event.target.value) },
                    },
                  })
                }
              >
                {SURPRISED_ON.map((on) => (
                  <option key={on} value={on}>
                    {on === 1 ? "1" : `1–${on}`}
                  </option>
                ))}
              </select>
              <DieInput
                value={state.surprise[side].die}
                title={`Surprise die for ${SIDE_NAMES[side]}; leave empty if they cannot be surprised`}
                rollTitle={`Roll surprise for ${SIDE_NAMES[side]}`}
                onChange={(die) =>
                  update({
                    surprise: { ...state.surprise, [side]: { ...state.surprise[side], die } },
                  })
                }
              />
            </span>
          ))}
        </div>
      )}
      {tie && !surpriseSide && (
        <p className="tie">Tied roll: blows land together; weapons strike in speed factor order.</p>
      )}
      <div className="sides">{sides.map(renderSide)}</div>
      {started && (
        <ul className="order">
          {sequence.map((turn) => {
            const combatant = byId.get(turn.id);
            return combatant ? renderRow(combatant, turn) : null;
          })}
        </ul>
      )}
      {isGM && (
        <div className="controls">
          <button onClick={() => stepBy(-1)} disabled={!started} title="Previous combatant">
            <ChevronLeft size={16} />
          </button>
          <button
            className="text primary"
            onClick={() => stepBy(1)}
            disabled={order.length === 0 || startBlocked}
            title={startBlocked ? "Roll initiative for both sides first" : undefined}
          >
            {advanceLabel} <ChevronRight size={16} />
          </button>
          <span className="spacer" />
          <button onClick={startNewRound} title="New round: clear declarations and initiative">
            <RotateCcw size={14} />
          </button>
          {confirm?.kind === "end" ? (
            <button className="text danger" onClick={endCombat}>
              End combat?
            </button>
          ) : (
            <button
              onClick={() => setConfirm({ kind: "end", since: Date.now() })}
              title="End combat: remove Foes, keep the Party, back to round 1"
            >
              <Flag size={14} />
            </button>
          )}
          {confirm?.kind === "clear" ? (
            <button className="text danger" onClick={clearAll}>
              Clear all?
            </button>
          ) : (
            <button
              onClick={() => setConfirm({ kind: "clear", since: Date.now() })}
              title="Clear all: remove everyone"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
