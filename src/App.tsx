import OBR from "@owlbear-rodeo/sdk";
import {
  ArrowLeftRight,
  ArrowUpFromLine,
  BowArrow,
  ChevronLeft,
  ChevronRight,
  Cross,
  Dices,
  DoorOpen,
  Flag,
  Footprints,
  Hand,
  HandGrab,
  LucideIcon,
  MessageCircle,
  Plus,
  RotateCcw,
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
  patchCombatants,
  removeCombatants,
  requestDeclaration,
  rollD6,
  selectOnMap,
  setSide,
  useBackgroundStatus,
  useCombat,
  writeState,
} from "./obr";
import {
  ACTIONS,
  ActionKey,
  Combatant,
  Side,
  individualLostSegments,
  lostSegments,
  rosterSide,
  sideOrder,
  step,
  takesCastingTime,
  takesNote,
  turnOrder,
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
  return combatant.castingTime === null ? label : `${label}, ${segments(combatant.castingTime)}`;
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
 * A spell's casting time in segments. Saved on blur or Enter rather than per
 * keystroke, so a half-typed number is never written to the token.
 */
function CastingTimeInput(props: { value: number | null; onCommit: (segments: number | null) => void }) {
  return (
    <input
      key={props.value ?? "none"}
      className="casting-time"
      type="number"
      min={1}
      max={CASTING_TIME_MAX}
      defaultValue={props.value ?? ""}
      placeholder="seg"
      title="Casting time in segments"
      onBlur={(event) => {
        const parsed = parseInt(event.target.value, 10);
        const next = parsed >= 1 && parsed <= CASTING_TIME_MAX ? parsed : null;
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
  const order = turnOrder(visible, state.init).map((c) => c.id);
  const activeIndex = state.activeId ? order.indexOf(state.activeId) : -1;
  /** The referee has pressed Start: the order is set and initiative is locked. */
  const started = state.activeId !== null;
  /** Surprise belongs to the opening of the encounter only. */
  const lost = state.round === 1 ? lostSegments(state.surprise) : { A: 0, B: 0 };

  const update = (patch: Partial<CombatState>) => writeState({ ...state, ...patch });

  const startNewRound = async () => {
    // Actions are declared and initiative rolled afresh every round.
    await patchCombatants(combatants.map((c) => c.id), NO_DECLARATION);
    await writeState({ ...EMPTY_STATE, round: state.round + 1 });
  };

  const stepBy = (direction: 1 | -1) => {
    const next = step(order, state.activeId, direction);
    if (next === "end") return startNewRound();
    // The ring marks the active token. Selecting it too would pop up Owlbear's
    // token controls on every step.
    return update({ activeId: next });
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
        (declaration.castingTime == null || takesCastingTime(c.action)));
    const ids = group.filter(fits).map((c) => c.id);
    if (isGM) patchCombatants(ids, declaration);
    else requestDeclaration(ids, declaration);
  };

  const declareAction = (combatant: Combatant, action: ActionKey) => {
    const next = combatant.action === action ? null : action;
    // The note and casting time describe the old action, so they go with it.
    declare(combatant, { action: next, note: "", castingTime: null });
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

  const renderRow = (combatant: Combatant) => {
    const ownLost = individualLostSegments(lost[combatant.side], combatant.reaction);
    const editable = canEdit(combatant.side);
    // Everyone declares before initiative is rolled, so every picker is open.
    // After that the badge shows instead, and opens or closes its row's picker.
    const pickerOpen = pickerOpenId === combatant.id;
    const showPicker = editable && (!bothRolled || pickerOpen);
    return (
      <li
        key={combatant.id}
        className={[
          "row",
          combatant.id === state.activeId ? "active" : "",
          selection.includes(combatant.id) ? "selected" : "",
          combatant.visible ? "" : "hidden-token",
        ].join(" ")}
      >
        <button className="who" onClick={() => selectOnMap(combatant.id)} title="Select on map">
          {combatant.imageUrl ? <img src={combatant.imageUrl} alt="" /> : <span className="no-img" />}
          <span className="name">{combatant.name}</span>
          {combatant.note && <span className="note">{combatant.note}</span>}
        </button>
        {(!showPicker || bothRolled) && canSee(combatant.side) && (
          <button
            className={pickerOpen ? "badge open" : "badge"}
            disabled={!editable}
            onClick={() => setPickerOpenId(pickerOpen ? null : combatant.id)}
            title={describeDeclaration(combatant)}
          >
            {combatant.action ? <ActionIcon action={combatant.action} /> : "–"}
            {combatant.castingTime !== null && <span className="cast">{combatant.castingTime}</span>}
          </button>
        )}
        {ownLost !== lost[combatant.side] && (
          <span className="chip on" title="Surprise after this combatant's Dexterity adjustment">
            {segments(ownLost)}
          </span>
        )}
        {isGM && (
          <span className="row-tools">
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
                  <CastingTimeInput
                    value={combatant.castingTime}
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
              </div>
            )}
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
        {members.length > 0 ? (
          <ul>{members.map(renderRow)}</ul>
        ) : (
          <p className="empty">{isGM ? "Select tokens on the map, then press +" : "No combatants"}</p>
        )}
      </section>
    );
  };

  const atEnd = activeIndex !== -1 && activeIndex === order.length - 1;
  const stepLabel = !started ? "Start" : atEnd ? "End round" : "Next";
  const startBlocked = !started && !bothRolled;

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
      {isGM && state.round === 1 && !started && (
        <div className="surprise">
          <span title="Roll a d6 for each side that could be surprised: 1 or 2 is surprised">
            Surprise
          </span>
          <span className="spacer" />
          {(["A", "B"] as const).map((side) => (
            <span key={side} className={`side-${side} surprise-roll`}>
              {SIDE_NAMES[side]}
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
      {tie && <p className="tie">Tied roll: both sides act at the same time.</p>}
      <div className="sides">{sides.map(renderSide)}</div>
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
            {stepLabel} <ChevronRight size={16} />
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
