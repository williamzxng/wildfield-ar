import { useEffect, useState, type RefObject } from "react";
import {
  Aperture,
  Camera,
  ChevronUp,
  CircleDot,
  Hand,
  Leaf,
  MapPin,
  RotateCcw,
  ScanLine,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import type { BallKind, Phase } from "../game/encounter";
import "../encounter.css";

export type EncounterViewProps = {
  videoRef: RefObject<HTMLVideoElement | null>;
  sceneRef: RefObject<HTMLDivElement | null>;
  overlayRef: RefObject<HTMLCanvasElement | null>;
  cameraState: "requesting" | "live" | "blocked" | "practice";
  xr: boolean;
  wheelOpen: boolean;
  selected: BallKind;
  hovered?: BallKind | null;
  phase: Phase;
  message?: string;
  notice?: string;
  handCursor?: { x: number; y: number; pinch: boolean } | null;
  onChoose: (kind: BallKind) => void;
  onWheel: () => void;
  onSettings: () => void;
  onCamera: () => void;
  onPractice: () => void;
  onReset: () => void;
  onDismissNotice?: () => void;
  input: "touch" | "hand";
  showLandmarks?: boolean;
};

const ballNames: Record<BallKind, string> = {
  standard: "Standard",
  advanced: "Advanced",
  premium: "Premium",
};
const wheelOrder: BallKind[] = ["advanced", "standard", "premium"];

export function EncounterView(props: EncounterViewProps) {
  const {
    cameraState,
    wheelOpen,
    xr,
    phase,
    input,
    handCursor,
    message,
    notice,
  } = props;
  const sceneAvailable = cameraState === "live" || xr;
  const choosing = wheelOpen && phase === "ready";
  const waiting = cameraState === "requesting" && !xr;
  const [quiet, setQuiet] = useState(false);

  useEffect(() => {
    setQuiet(false);
    if (choosing || phase !== "ready") return;
    const t = window.setTimeout(() => setQuiet(true), 3600);
    return () => window.clearTimeout(t);
  }, [choosing, phase, input, message]);

  const hint = message || (choosing ? "Pick up a ball" : "");
  const regularNotice = !!notice && cameraState !== "blocked";

  return (
    <div
      className={`encounter-view${xr ? " is-spatial" : ""}${sceneAvailable ? " has-camera" : ""}${choosing ? " is-choosing" : ""}`}
    >
      {!sceneAvailable && (
        <div className="encounter-grove" aria-hidden="true" />
      )}
      <video
        className="encounter-video"
        style={{ opacity: cameraState === "live" && !xr ? 1 : 0 }}
        ref={props.videoRef}
        autoPlay
        muted
        playsInline
        aria-hidden="true"
      />
      <div className="encounter-light" aria-hidden="true" />
      <div
        className="encounter-playfield"
        ref={props.sceneRef}
        aria-label="Monster and ball throwing area"
      />
      <canvas
        className="encounter-landmarks"
        hidden={!props.showLandmarks || input !== "hand" || !sceneAvailable}
        ref={props.overlayRef}
        aria-hidden="true"
      />

      <div className="encounter-top">
        <div
          className="creature-tag"
          aria-label="Mossprout, grass type, level 1"
        >
          <span className="creature-tag-leaf">
            <Leaf size={16} />
          </span>
          <strong>Mossprout</strong>
          <span className="creature-level">Lv. 1</span>
        </div>
        <div className="encounter-tools">
          {cameraState === "practice" && !xr && (
            <button
              className="encounter-chip"
              onClick={props.onCamera}
              aria-label="Enable camera"
            >
              <Camera size={16} />
              <span>Camera</span>
            </button>
          )}
          <button
            className="encounter-round"
            aria-label="Encounter settings"
            title="Encounter settings"
            onClick={props.onSettings}
          >
            <Settings2 size={18} />
          </button>
        </div>
      </div>

      {(waiting || (cameraState === "blocked" && !xr)) && (
        <div className="camera-access" role="status">
          <Camera size={15} />
          <span>
            {waiting
              ? "Allow camera access to play in AR."
              : notice || "Camera unavailable. Play in the grove or retry."}
          </span>
          {!waiting && <button onClick={props.onCamera}>Retry</button>}
          <button
            className="access-practice"
            onClick={props.onPractice}
            aria-label="Use practice mode"
            title="Use practice mode"
          >
            <X size={15} />
          </button>
        </div>
      )}
      {regularNotice && (
        <div
          role="status"
          className={"encounter-toast" + (waiting ? " below-access" : "")}
        >
          <span>{notice}</span>
          {props.onDismissNotice && (
            <button
              aria-label="Dismiss message"
              onClick={props.onDismissNotice}
            >
              <X size={15} />
            </button>
          )}
        </div>
      )}
      {input === "hand" &&
        handCursor &&
        cameraState === "live" &&
        !xr &&
        phase === "ready" && (
          <div
            aria-hidden="true"
            className={`hand-aim${handCursor.pinch ? " pinched" : ""}${props.hovered ? " over-ball" : ""}`}
            style={{
              left: handCursor.x * 100 + "%",
              top: handCursor.y * 100 + "%",
            }}
          />
        )}

      {choosing && (
        <div
          className="encounter-wheel"
          role="group"
          aria-label="Capture ball wheel"
        >
          <div className="wheel-instrument" aria-hidden="true">
            <div className="wheel-orbit" />
            <div className="wheel-inner-orbit" />
            <div className="wheel-ticks" />
          </div>
          {wheelOrder.map((kind) => (
            <button
              type="button"
              key={kind}
              data-wheel-ball={kind}
              className={`wheel-ball ball-${kind}${props.hovered === kind ? " hand-target" : ""}`}
              aria-label={`Pick up ${ballNames[kind]} Ball`}
              onClick={() => props.onChoose(kind)}
            >
              <img alt="" draggable={false} src={`/balls/${kind}.png`} />
              <span>{ballNames[kind]}</span>
            </button>
          ))}
          <div className="wheel-caption">
            <ChevronUp size={14} />
            <span>{hint}</span>
          </div>
        </div>
      )}
      {!choosing && phase !== "success" && phase !== "placing" && hint && (
        <div
          className={`encounter-hint${quiet && phase === "ready" ? " quiet" : ""}`}
          role="status"
        >
          {phase === "held" ? (
            <Hand size={14} />
          ) : phase === "ready" ? (
            <ChevronUp size={15} />
          ) : (
            <CircleDot size={14} />
          )}
          <span>{hint}</span>
        </div>
      )}
      {phase === "placing" && (
        <div className="placement-hint">
          <ScanLine size={18} />
          <span>{message || "Tap a detected floor to place Mossprout"}</span>
        </div>
      )}
      {phase === "success" && (
        <div className="encounter-caught" role="status">
          <Sparkles />
          <strong>Creature Captured!</strong>
          <button onClick={props.onReset}>
            <RotateCcw size={15} />
            New encounter
          </button>
        </div>
      )}

      <div className="encounter-bottom">
        {!sceneAvailable && choosing && (
          <span className="encounter-location">
            <MapPin size={13} />
            Mosswood Grove
          </span>
        )}
        {!choosing && phase === "ready" && (
          <button
            type="button"
            className="reopen-wheel encounter-round"
            aria-label="Open ball wheel"
            title={`Change ${ballNames[props.selected]} Ball`}
            onClick={props.onWheel}
          >
            <Aperture size={20} />
          </button>
        )}
      </div>
    </div>
  );
}

export default EncounterView;
