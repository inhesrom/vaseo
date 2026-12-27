import { useTerminalDimensions } from "@opentui/react";
import { useApp, useSettings } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { GROUP_BY, type GroupBy } from "../sidebar/model";
import { Overlay, overlayInner } from "./Overlay";
import { SelectList } from "./SelectList";

export const GROUP_LABELS: Record<GroupBy, string> = { project: "Project", status: "Status", none: "None" };
const DETAILS: Record<GroupBy, string> = {
  project: "One group per project, most recently used first",
  status: "Needs input, failed, ready to review, working, done",
  none: "One list, most recently used first",
};

/** What the sidebar groups workspaces by. */
export function GroupByModal() {
  const t = useTheme();
  const { ui, settings } = useApp();
  const { width } = useTerminalDimensions();
  const current = useSettings((s) => s.settings.groupBy);
  return (
    <Overlay title="Group workspaces by" width={64} height={6 + GROUP_BY.length * 2} footer="⏎ choose · esc close">
      <SelectList
        items={GROUP_BY.map((id) => ({
          id,
          label: GROUP_LABELS[id],
          detail: DETAILS[id],
          hint: id === current ? "current" : "",
          marker: { glyph: id === current ? "●" : "○", color: id === current ? t.accent : t.subtle },
        }))}
        filterable={false}
        initialId={current}
        width={overlayInner(64, width)}
        height={GROUP_BY.length * 2}
        onCancel={() => ui.actions.closeModal()}
        onSelect={(it) => {
          ui.actions.closeModal();
          settings.actions.update({ groupBy: it.id as GroupBy });
        }}
      />
    </Overlay>
  );
}
