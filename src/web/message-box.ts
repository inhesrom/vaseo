import { selection } from "../keyboard/commands";
import type { AppContextValue } from "../stores/context";
import { applyMention, filterMentions, mentionAt, replaceToken, skillAt } from "../ui/agent/mentions";
import type { AgentCommand } from "../paseo/host-runtime";
import { inlineSkills, parseSlash, slashMatches, visibleSlash, withAgentCommands } from "../ui/agent/slash";

const LINE = 22;
const PAD = 22;
const MAX_IMAGE = 10 * 1024 * 1024;

/**
 * Where a phone writes to the agent: an ordinary text field, so autocorrect, dictation and
 * selection work as usual. It is sent as a whole.
 */
export function mountMessageBox(state: AppContextValue, options: { keyboardUp: () => boolean; onChange: () => void; onSent: () => void }) {
  const { ui, store, runtimes } = state;
  const form = document.getElementById("compose") as HTMLFormElement;
  const box = document.getElementById("msg") as HTMLTextAreaElement;
  const send = document.getElementById("send") as HTMLButtonElement;
  const hints = document.getElementById("hints")!;
  const attach = document.getElementById("attach") as HTMLButtonElement;
  const picker = document.getElementById("images") as HTMLInputElement;
  let shownFor = "";
  let commands: { key: string; list: AgentCommand[] } | null = null;
  let files: { key: string; list: string[] } | null = null;

  const now = () => {
    const s = selection({ ui, store });
    return { ...s, key: `${s.hostId}:${s.agentId ?? ""}` };
  };
  const busy = () => {
    const { agent } = now();
    return !!agent && (agent.activeTurn !== undefined ? !!agent.activeTurn : agent.status === "running");
  };

  /** With the on-screen keyboard up: at least three lines, and up to half of what is left. */
  const grow = () => {
    const up = options.keyboardUp();
    const room = window.visualViewport!.height * (up ? 0.5 : 0.4);
    box.style.height = "auto";
    const least = (up ? 3 : 1) * LINE + PAD;
    box.style.height = `${Math.max(least, Math.min(box.scrollHeight, Math.max(3 * LINE + PAD, room)))}px`;
  };
  const set = (text: string, cursor = text.length) => {
    box.value = text;
    box.setSelectionRange(cursor, cursor);
    ui.actions.setDraft(now().key, text);
    update();
  };

  const slashList = () => withAgentCommands(visibleSlash({ ui, store, runtimes }), commands?.key === now().key ? commands.list : []);
  /** The agent's own commands and skills; read when a / is typed. */
  const readCommands = () => {
    const { hostId, agentId, key } = now();
    if (!hostId || !agentId || commands?.key === key) return;
    commands = { key, list: [] };
    void runtimes.get(hostId)?.agentCommands(agentId).then((list) => {
      if (commands?.key !== key) return;
      commands = { key, list };
      suggest();
    }).catch(() => {
      if (commands?.key === key) commands = null; // the next letter tries again
    });
  };

  // ── "/" commands and "@" files, as a row of buttons above the box ──
  const suggest = () => {
    const choices: { label: string; note?: string; pick: () => void }[] = [];
    const { hostId, workspaceId } = now();
    if (box.value.startsWith("/")) {
      readCommands();
      for (const c of slashMatches(box.value, slashList()).slice(0, 8)) choices.push({ label: `/${c.name}`, note: c.title, pick: () => set(`/${c.name} `) });
    } else {
      const typing = document.activeElement === box;
      const mention = typing ? mentionAt(box.value, box.selectionStart) : null;
      const skill = typing && !mention ? skillAt(box.value, box.selectionStart) : null;
      if (skill) {
        readCommands();
        for (const c of slashMatches(`/${skill.query}`, inlineSkills(commands?.list ?? [])).slice(0, 8)) {
          choices.push({ label: `/${c.name}`, note: c.title, pick: () => {
            const next = replaceToken(box.value, skill, box.selectionStart, `/${c.name} `);
            set(next.text, next.cursor);
          } });
        }
      }
      const key = `${hostId}:${workspaceId}`;
      if (mention && hostId && workspaceId) {
        if (files?.key !== key) {
          files = { key, list: [] };
          void runtimes.get(hostId)?.mentionFiles(workspaceId).then((list) => {
            files = { key, list };
            suggest();
          }).catch(() => {});
        }
        for (const path of filterMentions(files!.list, mention.query)) {
          choices.push({ label: path.split("/").pop()!, note: path, pick: () => {
            const next = applyMention(box.value, box.selectionStart, path);
            set(next.text, next.cursor);
          } });
        }
      }
    }
    hints.hidden = !choices.length;
    hints.replaceChildren(...choices.map((c) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = c.label;
      if (c.note) b.title = c.note;
      // Keeps the keyboard open.
      for (const type of ["pointerdown", "mousedown"]) b.addEventListener(type, (e) => e.preventDefault());
      b.addEventListener("click", c.pick);
      return b;
    }));
  };

  const paint = () => {
    const { key, agentId } = now();
    if (key !== shownFor) {
      shownFor = key;
      box.value = ui.getState().drafts[key] ?? "";
      queueMicrotask(update);
    }
    const images = ui.getState().images[key]?.length ?? 0;
    const stop = !box.value.trim() && !images && busy();
    send.textContent = stop ? "■" : "↑";
    send.setAttribute("aria-label", stop ? "Stop the agent" : "Send");
    send.classList.toggle("stop", stop);
    send.disabled = !agentId || (!stop && !box.value.trim() && !images);
    attach.textContent = images ? String(images) : "+";
    attach.setAttribute("aria-label", images ? `${images} images attached, tap to remove` : "Attach images");
    attach.classList.toggle("on", images > 0);
    box.placeholder = busy() ? "Steer the agent…" : "Message the agent…";
  };
  const update = () => {
    grow();
    suggest();
    paint();
    options.onChange();
  };

  box.addEventListener("input", () => {
    const { agentId, key } = now();
    if (agentId) ui.actions.setDraft(key, box.value);
    update();
  });
  box.addEventListener("selectionchange", suggest);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const { hostId, agentId, key } = now();
    const runtime = hostId ? runtimes.get(hostId) : undefined;
    if (!runtime || !agentId) return;
    let text = box.value.trim();
    const images = ui.getState().images[key] ?? [];
    try {
      if (!text && !images.length) {
        if (busy()) await runtime.cancel(agentId);
        return;
      }
      const slash = text.startsWith("/") ? parseSlash(text, slashList()) : null;
      set("");
      if (slash && "run" in slash.command) return void (await slash.command.run({ ui, store, runtimes }, slash.args));
      if (slash) text = `/${slash.command.name}${slash.args ? ` ${slash.args}` : ""}`;
      ui.actions.dropImages(key);
      options.onSent();
      await runtime.send(agentId, text, images.length ? { images } : undefined);
    } catch (err) {
      if (!box.value && now().key === key) set(text);
      for (const image of images) ui.actions.attachImage(key, image);
      ui.actions.toast(`Not sent: ${err instanceof Error ? err.message : String(err)}`, "error", 6000);
    }
  });

  attach.addEventListener("click", () => {
    const { key } = now();
    if (ui.getState().images[key]?.length) ui.actions.dropImages(key);
    else picker.click();
  });
  picker.addEventListener("change", async () => {
    const { key } = now();
    for (const file of Array.from(picker.files ?? []).slice(0, 4)) {
      if (file.size > MAX_IMAGE) {
        ui.actions.toast(`${file.name} is over 10 MB`, "error");
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      ui.actions.attachImage(key, { data: btoa(binary), mimeType: file.type });
    }
    picker.value = "";
  });

  ui.subscribe(paint);
  store.subscribe(paint);
  return { form, box, grow: update };
}
