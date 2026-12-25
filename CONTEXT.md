# vaseo

A keyboard-first client for Paseo that looks and behaves the same in a terminal and in a web browser.

## Language

**Daemon**:
The Paseo server process that owns agents, terminals and worktrees on one machine. vaseo never replaces it.
_Avoid_: Backend, server

**Host**:
A saved connection to one daemon, local or remote.
_Avoid_: Machine, remote, server

**TUI client**:
vaseo running in a terminal.
_Avoid_: CLI, desktop app

**Web client**:
vaseo running in a browser, showing the same interface as the TUI client.
_Avoid_: Web UI (that is Paseo's own browser app), site

**Workspace**:
A folder registered with a daemon, either a plain checkout or a worktree, that holds agents and terminals.
_Avoid_: Project (a project groups workspaces), session

**Agent**:
One coding-agent conversation running in a workspace.
_Avoid_: Session, chat, thread

**Tab**:
One open view in a workspace: an agent, terminal, file, diff or pull request.
_Avoid_: Buffer, window

**Split**:
A division of the main area so that several tabs are visible at once.
_Avoid_: Pane group, window

**Mode**:
What typed keys currently mean: Normal, Insert, Visual, Terminal or Command.
_Avoid_: Agent mode (the provider's plan/edit setting; always say "agent mode" for that)

**Leader**:
The Space key in Normal mode, which opens the key popup.
_Avoid_: Prefix
