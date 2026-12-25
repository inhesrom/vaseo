import { useKeyboard, useTerminalDimensions, createRoot } from "@opentui/react"
import { useState } from "react"
function App() {
  const [n, setN] = useState(0); const [last, setLast] = useState("none"); const [text, setText] = useState(""); const d = useTerminalDimensions()
  useKeyboard((k) => { setLast(`${k.ctrl ? "ctrl+" : ""}${k.shift ? "shift+" : ""}${k.name}`); if (k.name === "j") setN((v) => v + 1); if (k.name === "k") setN((v) => v - 1) })
  return (
    <box style={{ flexDirection: "column", padding: 1, backgroundColor: "#1e1e2e", width: "100%", height: "100%" }}>
      <box style={{ border: true, borderColor: "#cba6f7", padding: 1, height: 7 }} title="OpenTUI React in a browser">
        <text fg="#cdd6f4">{`count ${n}`}</text><text fg="#a6adc8">{`last key ${last}`}</text><text fg="#6c7086">{`${d.width} x ${d.height}`}</text>
      </box>
      <box style={{ height: 3, border: true, borderColor: "#89b4fa" }} title="input"><input focused placeholder="type here" onInput={setText} /></box>
      <text fg="#a6e3a1">{`typed: ${text}`}</text>
      <scrollbox style={{ flexGrow: 1 }}>{Array.from({ length: 80 }, (_, i) => <text key={i} fg="#89b4fa">{`row ${i} ● ▲ ⣾ ┃ ✓`}</text>)}</scrollbox>
    </box>)
}
export async function start(renderer: any) { createRoot(renderer).render(<App />) }
