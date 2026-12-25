// PROOF: patteo against a real daemon. The password stays in memory only.
import { createRoot } from "@opentui/react"
import { AppRoot, createAppState } from "../../patteo/src/app-root"
export async function start(renderer: any) {
  const { url, password } = (window as any).login
  const state = createAppState({ persist: false, hostsFile: { defaultHostId: "h", hosts: [{ id: "h", label: new URL(url).hostname, url, password }] }, settings: { transparent: false } })
  ;(window as any).login = undefined; (window as any).live = { status: () => state.store.getState().hosts.h?.connection, version: () => state.runtimes.get("h")?.api.daemon.getLastServerInfoMessage()?.version }
  state.runtimes.start("h"); createRoot(renderer).render(<AppRoot state={state} onQuit={() => location.reload()} />)
  return state
}
