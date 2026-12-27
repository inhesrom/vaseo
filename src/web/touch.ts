/** The touch controls around the terminal: bottom bar, message box, and keys for terminals. */
import { activeTerminal, selection } from "../keyboard/commands";
import { runCommand } from "../keyboard/dispatch";
import type { AppContextValue } from "../stores/context";
import { layoutOf, viewKey } from "../stores/ui";
import { focusedLeaf, leaves, parseTab } from "../ui/workspace/layout-model";
import { COMPACT_COLS } from "../util/touch";
import { mountGestures, type Terminal } from "./gestures";
import { mountMessageBox } from "./message-box";

export type Pane = "spaces" | "chat" | "changes" | "terminal";

const byId = (id: string) => document.getElementById(id)!;
/** How much shorter the page has to get before it counts as the on-screen keyboard. */
const KEYBOARD_PX = 140;

/** Returns what should receive the keys typed on the phone's keyboard. */
export function mountTouch(state: AppContextValue, term: Terminal, emit: (data: string) => void, refit: () => void): (data: string) => void {
  const { ui, store } = state;
  const surface = byId("term");
  const root = byId("root");
  const nav = byId("nav");
  const keys = byId("bar");
  const compact = () => term.cols < COMPACT_COLS;
  const blur = () => (document.activeElement as HTMLElement | null)?.blur();

  // ── Panes ──
  const activeKind = () => {
    const key = viewKey(ui.getState());
    const id = key ? ui.getState().tabs[key]?.active : null;
    return id ? parseTab(id).kind : "agent";
  };
  /** Which button of the bottom bar is lit. */
  const pane = (): Pane => {
    const u = ui.getState();
    const kind = activeKind();
    if (compact() && u.panelOpen) return "changes";
    if (compact() && u.sidebarVisible) return "spaces";
    if (kind === "terminal") return "terminal";
    return kind !== "agent" || u.panelOpen ? "changes" : "chat";
  };
  const go = (to: Pane) => {
    const u = ui.getState();
    ui.actions.closeModal();
    if (to !== "changes" && u.panelOpen) ui.actions.togglePanel();
    const wantsLeft = to === "spaces" || (to === "changes" && !compact());
    if (wantsLeft && !u.sidebarVisible) ui.actions.toggleSidebar();
    if (compact() && to !== "spaces" && u.sidebarVisible) ui.actions.toggleSidebar();
    if (to === "changes") ui.actions.openPanel(u.panelTab === "files" && !u.panelOpen ? "changes" : u.panelTab);
    if (to === "terminal" && !activeTerminal({ ui, store })) runCommand("terminal.toggle");
    if (to === "chat") {
      ui.actions.setFocus("main");
      const key = viewKey(ui.getState());
      if (key && activeKind() !== "agent") {
        const layout = layoutOf(ui.getState(), key);
        const recent = [focusedLeaf(layout), ...leaves(layout.root)].flatMap((x) => [...x.tabs.mru, ...x.tabs.tabs]);
        const agent = recent.find((id) => parseTab(id).kind === "agent");
        if (agent) ui.actions.showTab(key, agent);
      }
    }
    blur();
  };

  // ── The on-screen keyboard ──
  const viewport = window.visualViewport!;
  const tallest = new Map<number, number>();
  const keyboardUp = () => {
    const width = Math.round(viewport.width);
    const top = Math.max(tallest.get(width) ?? 0, viewport.height);
    tallest.set(width, top);
    return top - viewport.height > KEYBOARD_PX;
  };

  const message = mountMessageBox(state, {
    keyboardUp,
    onChange: () => paint(),
    onSent: () => {
      if (pane() !== "chat" || ui.getState().modal) return;
      ui.actions.setFocus("main");
      emit("G"); // the latest message, wherever the conversation was scrolled to
    },
  });

  // ── Bottom bar ──
  const buttons = new Map<Pane | "more", HTMLButtonElement>();
  const badge = document.createElement("em");
  for (const [id, glyph, label] of [["spaces", "▤", "Spaces"], ["chat", "●", "Chat"], ["changes", "±", "Changes"], ["terminal", "❯", "Terminal"], ["more", "⋯", "More"]] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.id = id;
    const [icon, text] = [document.createElement("i"), document.createElement("span")];
    icon.textContent = glyph;
    text.textContent = label;
    button.append(icon, text, ...(id === "spaces" ? [badge] : []));
    button.addEventListener("click", () => {
      if (id !== "more") return go(id);
      if (ui.getState().modal) ui.actions.closeModal();
      else ui.actions.openModal({ kind: "palette" });
    });
    buttons.set(id, button);
    nav.append(button);
  }

  // ── Keys a phone keyboard lacks ──
  let ctrl = false;
  const setCtrl = (on: boolean) => {
    ctrl = on;
    ctrlButton.classList.toggle("on", on);
  };
  const typeKey = (data: string) => {
    if (ctrl && data.length === 1) {
      data = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
      setCtrl(false);
    }
    emit(data);
  };
  const addKey = (label: string, press: () => void) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    // Both, or Safari takes the focus away and closes the keyboard.
    for (const type of ["pointerdown", "mousedown"]) button.addEventListener(type, (e) => e.preventDefault());
    button.addEventListener("click", press);
    keys.append(button);
    return button;
  };
  addKey("Esc", () => typeKey("\x1b"));
  addKey("Tab", () => typeKey("\t"));
  const ctrlButton = addKey("Ctrl", () => setCtrl(!ctrl));
  for (const [label, data] of [["←", "\x1b[D"], ["↓", "\x1b[B"], ["↑", "\x1b[A"], ["→", "\x1b[C"], ["⏎", "\r"]] as const) addKey(label, () => typeKey(data));
  addKey("Aa", () => (surface.contains(document.activeElement) ? blur() : term.focus())).setAttribute("aria-label", "Show or hide the keyboard");

  // ── What shows when ──
  let shown = "";
  const paint = () => {
    const u = ui.getState();
    const s = selection({ ui, store });
    const at = pane();
    const typing = document.activeElement === message.box || surface.contains(document.activeElement);
    message.form.hidden = !!u.modal || !s.agentId || (compact() && at !== "chat");
    keys.hidden = !u.modal && at !== "terminal";
    nav.hidden = typing && (compact() || keyboardUp());
    const waiting = Object.values(store.getState().hosts).flatMap((h) => Object.values(h.agents)).filter((a) => !a.archivedAt && a.pendingPermissions?.length).length;
    badge.hidden = !waiting;
    badge.textContent = String(waiting);
    for (const [id, button] of buttons) button.classList.toggle("on", id === (u.modal ? "more" : at));
    const now = [message.form.hidden, keys.hidden, nav.hidden].join();
    if (now !== shown) {
      shown = now;
      requestAnimationFrame(fit);
    }
  };

  let wasUp = false;
  let until = 0;
  const fit = () => {
    if (window.scrollY) window.scrollTo(0, 0); // Safari scrolls to the field; the layout already makes room
    root.style.height = `${viewport.height}px`;
    root.style.top = `${viewport.offsetTop}px`;
    const up = keyboardUp();
    if (up !== wasUp) {
      wasUp = up;
      document.body.classList.toggle("keyboard", up);
      message.grow();
    }
  };
  // The keyboard slides in over about half a second, and not every step sends an event.
  const follow = () => {
    fit();
    if (performance.now() < until) requestAnimationFrame(follow);
  };
  for (const type of ["focusin", "focusout"]) {
    document.addEventListener(type, () => {
      setTimeout(paint, 0);
      until = performance.now() + 900;
      requestAnimationFrame(follow);
    });
  }
  viewport.addEventListener("resize", fit);
  viewport.addEventListener("scroll", fit);
  addEventListener("orientationchange", () => {
    tallest.clear();
    fit();
  });
  // ghostty-web drops size changes that come close together, which left the app squashed after the
  // keyboard closed. Measure again once the size has stopped moving.
  let settle: ReturnType<typeof setTimeout>;
  new ResizeObserver(() => {
    clearTimeout(settle);
    settle = setTimeout(refit, 120);
  }).observe(surface);

  mountGestures({
    surface,
    term,
    emit,
    onTap: () => {
      if (document.activeElement === message.box) blur();
      // A tap on a terminal means typing there, so it opens the keyboard.
      if (pane() === "terminal" && !ui.getState().modal) term.focus();
    },
    onSwipe: (direction) => {
      if (ui.getState().modal) return;
      if (direction === "right" && compact() && ["diff", "file", "pr"].includes(activeKind()) && !ui.getState().panelOpen) return go("changes");
      const order: Pane[] = compact() ? ["spaces", "chat", "changes"] : ["chat", "changes"];
      const i = order.indexOf(pane());
      const next = i < 0 ? undefined : order[i + (direction === "left" ? 1 : -1)];
      if (next) go(next);
    },
  });

  // Folding goes from two panes to one: stay on the conversation, not the list beside it.
  let was = compact();
  term.onResize(() => {
    const is = compact();
    if (is && !was && ui.getState().sidebarVisible && selection({ ui, store }).workspaceId) ui.actions.toggleSidebar();
    was = is;
    paint();
  });
  ui.subscribe(paint);
  store.subscribe(paint);
  fit();
  if (was && selection({ ui, store }).workspaceId) go("chat");
  paint();
  Object.assign(window, { vaseoTouch: { pane, go } });
  return typeKey;
}
