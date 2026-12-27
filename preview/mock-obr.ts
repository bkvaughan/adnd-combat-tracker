// Stand-in for the Owlbear SDK so the popover can be looked at in a plain
// browser tab (npm run preview:mock). It keeps a handful of tokens in memory,
// plays both the popover's and the background page's client, and draws a
// rough map beside the popover showing where the turn ring is. It covers only
// what the tracker calls; messages between two real clients are not modelled.
type Fn = (...args: any[]) => void;
const params = new URLSearchParams(location.search);
const role = params.get("role") === "player" ? "PLAYER" : "GM";
const token = (id: string, name: string, visible = true) => ({
  id, name, visible, type: "IMAGE", layer: "CHARACTER", zIndex: 1,
  metadata: { "com.adnd-combat-tracker/combatant": { side: id.startsWith("a") ? "A" : "B" } } as Record<string, unknown>,
  text: { plainText: "" }, image: { url: "" },
});
let items = [
  token("a1", "Fighter"), token("a2", "Magic-user"), token("a3", "Cleric"),
  token("b1", "Ogre"), token("b2", "Shaman"), token("b3", "Orc 1"), token("b4", "Orc 2", false),
];
let metadata: Record<string, unknown> = {};
let selection: string[] = [];
const on = { items: new Set<Fn>(), meta: new Set<Fn>(), player: new Set<Fn>() };
const channels = new Map<string, Set<Fn>>();
const sub = (set: Set<Fn>, cb: Fn) => { set.add(cb); return () => set.delete(cb); };
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const pick = (filter?: string[] | ((item: any) => boolean)) =>
  copy(!filter ? items : Array.isArray(filter) ? items.filter((i) => filter.includes(i.id)) : items.filter(filter));

// --- A stand-in map: tokens as discs, with the ring on whichever token the
// tracker's own turn-marker item is attached to.
let localItems: any[] = [];
const ringLog: string[] = [];
let ringOn: string | null = null;
const nameOf = (id: string | null) => items.find((i) => i.id === id)?.name ?? null;
function drawMap() {
  const marker = localItems.find((i) => i.metadata?.["com.adnd-combat-tracker/turn-marker"] !== undefined);
  const now: string | null = marker?.attachedTo ?? null;
  if (now !== ringOn) {
    ringLog.push(now ? `Ring on ${nameOf(now)}` : "Ring removed");
    ringOn = now;
  }
  let map = document.getElementById("mock-map");
  if (!map) {
    const style = document.createElement("style");
    style.textContent = `
      body { background: #222639; }
      .app { width: 380px; outline: 1px dashed #556; }
      #mock-map { position: fixed; left: 410px; top: 12px; width: 520px; font: 13px system-ui; color: #dde; }
      #mock-map h3 { margin: 0 0 8px; font-size: 13px; font-weight: 600; color: #99a; }
      #mock-map .tokens { display: flex; gap: 18px; margin-bottom: 22px; }
      #mock-map .token { width: 84px; text-align: center; }
      #mock-map .disc { position: relative; width: 48px; height: 48px; margin: 8px auto 12px; border-radius: 50%;
        display: flex; align-items: center; justify-content: center; font-weight: 700; color: #fff; }
      #mock-map .A .disc { background: #3f6fb5; } #mock-map .B .disc { background: #b5584f; }
      #mock-map .hidden { opacity: 0.45; }
      #mock-map .ring { position: absolute; inset: -8px; border-radius: 50%; border: 3px solid #5aa9f5;
        box-shadow: 0 0 10px #5aa9f5; animation: mock-pulse 1s ease-in-out infinite; }
      @keyframes mock-pulse { 50% { transform: scale(1.12); opacity: 0.6; } }
      #mock-map ol { margin: 0; padding-left: 22px; color: #bbc; line-height: 1.5; }
      #mock-map ol li:last-child { color: #fff; font-weight: 600; }`;
    document.head.append(style);
    map = document.createElement("div");
    map.id = "mock-map";
    document.body.append(map);
  }
  const disc = (i: any) => {
    const side = i.metadata["com.adnd-combat-tracker/combatant"]?.side ?? "none";
    const initials = i.name.split(" ").map((w: string) => w[0]).join("").slice(0, 2);
    return `<div class="token ${side} ${i.visible ? "" : "hidden"}"><div class="disc">${initials}${
      i.id === now ? '<span class="ring"></span>' : ""
    }</div>${i.name}</div>`;
  };
  const row = (side: string) =>
    `<div class="tokens">${items.filter((i) => i.metadata["com.adnd-combat-tracker/combatant"]?.side === side).map(disc).join("")}</div>`;
  map.innerHTML = `<h3>Map stand-in: the ring is the tracker's own turn-marker item</h3>${row("A")}${row("B")}
    <h3>Ring moves</h3><ol>${ringLog.map((l) => `<li>${l}</li>`).join("")}</ol>`;
}
(window as any).__mock = { ring: () => nameOf(ringOn), log: ringLog };
setTimeout(drawMap, 0);

/** Records every builder call as a property, enough for the tracker to read back. */
const builder = (type: string) => {
  const item: any = { id: crypto.randomUUID(), type, metadata: {} };
  const proxy: any = new Proxy({}, {
    get: (_, prop: string) => (prop === "build" ? () => item : (value: unknown) => { item[prop] = value; return proxy; }),
  });
  return proxy;
};

const OBR = {
  isAvailable: true,
  onReady: (cb: Fn) => setTimeout(cb, 0),
  theme: {
    getTheme: async () => ({ mode: "DARK", background: { paper: "#222639" } }),
    onChange: () => () => {},
  },
  scene: {
    isReady: async () => true,
    onReadyChange: () => () => {},
    getMetadata: async () => copy(metadata),
    setMetadata: async (patch: Record<string, unknown>) => {
      metadata = { ...metadata, ...copy(patch) };
      on.meta.forEach((cb) => cb(copy(metadata)));
    },
    onMetadataChange: (cb: Fn) => sub(on.meta, cb),
    items: {
      getItems: async (filter?: any) => pick(filter),
      updateItems: async (ids: string[], update: (draft: any[]) => void) => {
        const draft = copy(items.filter((i) => ids.includes(i.id)));
        update(draft);
        items = items.map((i) => draft.find((d) => d.id === i.id) ?? i);
        on.items.forEach((cb) => cb(copy(items)));
        drawMap();
      },
      onChange: (cb: Fn) => sub(on.items, cb),
      getItemBounds: async () => ({ center: { x: 0, y: 0 }, width: 100, height: 100 }),
      deleteItems: async () => {},
    },
    local: {
      getItems: async (filter?: (item: any) => boolean) => copy(filter ? localItems.filter(filter) : localItems),
      addItems: async (added: any[]) => { localItems = [...localItems, ...copy(added)]; drawMap(); },
      deleteItems: async (ids: string[]) => { localItems = localItems.filter((i) => !ids.includes(i.id)); drawMap(); },
    },
  },
  player: {
    getRole: async () => role,
    getSelection: async () => selection,
    onChange: (cb: Fn) => sub(on.player, cb),
    select: async (ids: string[]) => {
      selection = ids;
      on.player.forEach((cb) => cb({ role, selection }));
    },
  },
  broadcast: {
    sendMessage: async (channel: string, data: unknown) => {
      setTimeout(() => channels.get(channel)?.forEach((cb) => cb({ data: copy(data) })), 0);
    },
    onMessage: (channel: string, cb: Fn) => {
      if (!channels.has(channel)) channels.set(channel, new Set());
      return sub(channels.get(channel)!, cb);
    },
  },
  action: { setHeight: () => {} },
  viewport: { getHeight: async () => 900 },
  contextMenu: { create: () => {} },
};
export default OBR;
export const isImage = (item: any) => item.type === "IMAGE";
export const isEffect = (item: any) => item.type === "EFFECT";
export const isShape = (item: any) => item.type === "SHAPE";
export const buildEffect = () => builder("EFFECT");
export const buildShape = () => builder("SHAPE");
