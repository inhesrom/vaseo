// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { describe, expect, test } from "bun:test";
import { buildSidebarRows, foldKeys, moveCursor, resolveCursor, projectKey, statusKey, workspaceKey, type ProjectRow, type SidebarHost, type WorkspaceRow } from "../src/ui/sidebar/model";

const ws = (id: string, projectId: string, extra: Record<string, unknown> = {}) =>
  ({ id, projectId, projectDisplayName: projectId, name: id, title: null, status: "done", workspaceKind: "local_checkout",
     createdAt: "2026-01-01T00:00:00Z", activityAt: null, statusEnteredAt: null, pinnedAt: null, archivingAt: null, ...extra }) as any;
const agent = (id: string, workspaceId: string, extra: Record<string, unknown> = {}) =>
  ({ id, workspaceId, status: "idle", archivedAt: null, requiresAttention: false, pendingPermissions: [], ...extra }) as any;

const input = (collapsed: Record<string, true> = {}) => ({
  hosts: [{
  hostId: "h",
  label: "h",
  projects: { p1: { projectId: "p1", projectDisplayName: "alpha" } as any, p2: { projectId: "p2", projectDisplayName: "beta" } as any },
  workspaces: {
    a: ws("a", "p1", { activityAt: "2026-02-01T00:00:00Z" }),
    b: ws("b", "p1", { activityAt: "2026-03-01T00:00:00Z", status: "running" }),
    c: ws("c", "p1", { pinnedAt: "2026-01-01T00:00:00Z" }),
    d: ws("d", "p2", { activityAt: "2026-04-01T00:00:00Z" }),
  },
  agents: {
    x: agent("x", "b", { status: "running" }),
    y: agent("y", "b", { requiresAttention: true, pendingPermissions: [{}, {}] }),
    z: agent("z", "b", { archivedAt: "2026-01-01" }),
  },
  }],
  collapsed,
});

describe("sidebar model", () => {
  test("projects ordered by latest activity; pinned workspaces first, then recency", () => {
    const rows = buildSidebarRows(input());
    expect(rows.map((r) => (r.kind === "workspace" ? r.workspaceId : r.label))).toEqual(["beta", "d", "alpha", "c", "b", "a"]);
  });

  test("agent stats exclude archived agents", () => {
    const b = buildSidebarRows(input()).find((r) => r.kind === "workspace" && r.workspaceId === "b") as any;
    expect(b.agents).toEqual({ total: 2, running: 1, attention: 1, permissions: 2 });
  });

  test("collapsed project hides workspaces and rolls up status", () => {
    const rows = buildSidebarRows(input({ [projectKey("h", "p1")]: true }));
    const alpha = rows.find((r) => r.kind === "project" && r.label === "alpha") as any;
    expect(alpha.collapsed).toBe(true);
    expect(alpha.status).toBe("running");
    expect(rows.filter((r) => r.kind === "workspace").map((r: any) => r.workspaceId)).toEqual(["d"]);
  });

  test("cursor helpers", () => {
    const rows = buildSidebarRows(input());
    expect(resolveCursor(rows, null)).toBe(rows[1]!.key);
    expect(resolveCursor(rows, "gone")).toBe(rows[1]!.key);
    expect(moveCursor(rows, rows[0]!.key, -1)).toBe(rows[0]!.key);
    expect(moveCursor(rows, rows[0]!.key, 99)).toBe(rows.at(-1)!.key);
  });
});

describe("several hosts in one list", () => {
  const project = (id: string, key: string | undefined, extra = {}) => ({ projectId: id, projectKey: key, projectDisplayName: id, ...extra }) as any;
  const mac: SidebarHost = {
    hostId: "mac", label: "Mac Mini", agents: { x: agent("x", "same") },
    projects: { p1: project("p1", "remote:gh/vaseo"), only: project("only", "remote:gh/only") },
    workspaces: {
      same: ws("same", "p1", { status: "done", statusEnteredAt: "2026-03-01T00:00:00Z" }),
      odd: ws("odd", "only", { status: "from-the-future", statusEnteredAt: "2026-01-02T00:00:00Z" }),
    },
  };
  const ryzen: SidebarHost = {
    hostId: "ryzen", label: "mini-ryzen", agents: {},
    projects: { q1: project("q1", "remote:gh/vaseo", { projectCustomName: "Vaseo!" }) },
    workspaces: {
      same: ws("same", "q1", { status: "attention", statusEnteredAt: "2026-04-01T00:00:00Z" }),
      busy: ws("busy", "q1", { status: "waiting", statusEnteredAt: "2026-02-01T00:00:00Z" }),
      old: ws("old", "q1", { status: "done", statusEnteredAt: "2026-02-01T00:00:00Z" }),
      star: ws("star", "q1", { status: "done", pinnedAt: "2026-01-01T00:00:00Z", statusEnteredAt: "2026-01-01T00:00:00Z" }),
      loose: ws("loose", null as never, { projectDisplayName: null, status: "running" }),
    },
  };
  const rows = (extra = {}) => buildSidebarRows({ hosts: [mac, ryzen], showHost: true, collapsed: {}, ...extra });
  const shape = (list: ReturnType<typeof rows>) => list.map((r) => (r.kind === "workspace" ? `${r.hostId}/${r.workspaceId}` : `# ${r.label}`));

  test("a repository on two hosts is one project, and equal ids stay apart", () => {
    expect(shape(rows())).toEqual(["# Vaseo!", "ryzen/star", "ryzen/same", "mac/same", "ryzen/busy", "ryzen/old", "# only", "mac/odd", "# No project", "ryzen/loose"]);
    const vaseo = rows()[0] as ProjectRow;
    expect(vaseo.projects).toEqual([{ hostId: "ryzen", projectId: "q1" }, { hostId: "mac", projectId: "p1" }]); // most recent first
    const macs = rows().find((r) => r.key === workspaceKey("mac", "same")) as WorkspaceRow;
    expect([macs.detail, macs.agents.total]).toEqual(["Mac Mini", 1]);
    expect((rows().find((r) => r.key === workspaceKey("ryzen", "same")) as WorkspaceRow).agents.total).toBe(0);
  });

  test("a shared project stays folded when only one of its hosts is connected", () => {
    const collapsed = Object.fromEntries(foldKeys(rows()[0] as ProjectRow).map((k) => [k, true as const]));
    for (const hosts of [[mac, ryzen], [mac], [ryzen]]) expect((buildSidebarRows({ hosts, collapsed }).find((r) => r.kind === "project" && r.projects.length && r.label !== "only") as ProjectRow).collapsed).toBe(true);
  });

  test("two projects of one repository on the same host are not merged", () => {
    const twice = { ...mac, projects: { ...mac.projects, p2: project("p2", "remote:gh/vaseo") } };
    expect(buildSidebarRows({ hosts: [twice], collapsed: {} }).filter((r) => r.kind === "project")).toHaveLength(3);
  });

  test("by status: Paseo's order, newest first, nothing lost, and each row says where it is", () => {
    const list = rows({ groupBy: "status" });
    expect(shape(list)).toEqual(["# Ready to review", "ryzen/same", "# Working", "ryzen/loose", "# Waiting", "ryzen/busy", "# Done", "ryzen/star", "mac/same", "ryzen/old", "mac/odd"]);
    expect(list.filter((r) => r.kind === "workspace").map((r) => r.detail)).toEqual(["mini-ryzen · Vaseo!", "mini-ryzen", "mini-ryzen · Vaseo!", "mini-ryzen · Vaseo!", "Mac Mini · Vaseo!", "mini-ryzen · Vaseo!", "Mac Mini · only"]);
    const folded = rows({ groupBy: "status", collapsed: { [statusKey("done")]: true } });
    expect(folded.at(-1)).toMatchObject({ kind: "status", collapsed: true, workspaceCount: 4 });
  });

  test("ungrouped: one list without headers", () => {
    expect(shape(rows({ groupBy: "none" }))).toEqual(["ryzen/star", "ryzen/same", "mac/same", "ryzen/busy", "ryzen/old", "mac/odd", "ryzen/loose"]);
  });
});
