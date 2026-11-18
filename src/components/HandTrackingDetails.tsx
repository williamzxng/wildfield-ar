import { useEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, Hand } from "lucide-react";
import type { HandDiagnostics } from "../ar/handOverlay";

interface Props {
  root: RefObject<HTMLDivElement | null>;
  label: string;
  mode: string;
}

export function HandTrackingDetails({ root, label, mode }: Props) {
  const details = useRef<HTMLDetailsElement>(null);
  const latest = useRef<HandDiagnostics | null>(null);
  const [snapshot, setSnapshot] = useState<HandDiagnostics | null>(null);
  const [holdingBall, setHoldingBall] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [selectable, setSelectable] = useState("");
  useEffect(() => {
    const target = root.current;
    const onDiagnostics = (event: Event) => {
      latest.current = (event as CustomEvent<HandDiagnostics>).detail;
      setHoldingBall(latest.current.ballHeld);
      if (details.current?.open) setSnapshot(latest.current);
    };
    target?.addEventListener("wildfield-hand-diagnostics", onDiagnostics);
    return () =>
      target?.removeEventListener("wildfield-hand-diagnostics", onDiagnostics);
  }, [root]);

  const rows = [
    ["Camera mode", mode],
    ["Tracker", snapshot?.backend ?? "Starting"],
    ["Image size", snapshot?.input || "Waiting for images"],
    ["Camera samples", snapshot ? String(snapshot.frames) : "—"],
    ["Frames processed", snapshot ? String(snapshot.results) : "—"],
    ["Hand detections", snapshot ? String(snapshot.detections) : "—"],
    ["Glove updates", snapshot ? snapshot.drawHz + " / sec" : "—"],
    ["Tracked poses", snapshot ? snapshot.detectionHz + " / sec" : "—"],
    [
      "Last inference",
      snapshot?.inferenceMs ? Math.round(snapshot.inferenceMs) + " ms" : "—",
    ],
    ["Reference hand test", snapshot?.selfTest || "Waiting"],
  ];
  async function copy() {
    const build = document
      .querySelector<HTMLScriptElement>('script[type="module"][src]')
      ?.src.split("/")
      .pop();
    const report = [
      "Wildfield AR",
      label,
      ...rows.map(([key, value]) => key + "  " + value),
      "Build  " + (build || "local"),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(report);
      setCopyStatus("Copied");
    } catch {
      setSelectable(report);
      setCopyStatus("Select and copy the report");
    }
  }

  return (
    <details
      ref={details}
      className="hand-details"
      onToggle={() => {
        if (details.current?.open) setSnapshot(latest.current);
        else {
          setCopyStatus("");
          setSelectable("");
        }
      }}
    >
      <summary
        className="hand-indicator"
        aria-label={
          (holdingBall ? "Ball in hand" : label) + ", tracking details"
        }
      >
        <Hand size={15} aria-hidden />
        <span role="status">{holdingBall ? "Ball in hand" : label}</span>
        <ChevronDown size={13} aria-hidden />
      </summary>
      <div className="tracking-panel">
        <strong>Tracking details</strong>
        <dl>
          {rows.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <button type="button" onClick={copy}>
          Copy report
        </button>
        {copyStatus && <span role="status">{copyStatus}</span>}
        {selectable && (
          <textarea
            readOnly
            value={selectable}
            aria-label="Tracking report"
            onFocus={(event) => event.target.select()}
          />
        )}
      </div>
    </details>
  );
}
