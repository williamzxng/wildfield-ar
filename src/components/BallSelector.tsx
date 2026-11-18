import type { PointerEvent } from "react";
import { Check, Layers3 } from "lucide-react";
import type { BallKind } from "../game/encounter";
import { captureRules } from "../game/encounter";

const kinds: BallKind[] = ["standard", "advanced", "premium"];
const names = {
  standard: "Standard Ball",
  advanced: "Advanced Ball",
  premium: "Premium Ball",
};
type Props = {
  selected: BallKind;
  disabled: boolean;
  select: (kind: BallKind) => void;
  onBallPointer: (
    event: PointerEvent<HTMLButtonElement>,
    kind: BallKind,
  ) => void;
};

export function BallSelector({
  selected,
  disabled,
  select,
  onBallPointer,
}: Props) {
  return (
    <section className="loadout">
      <h2>
        <Layers3 />
        Capture loadout
      </h2>
      <div className="ball-list">
        {kinds.map((kind) => (
          <button
            key={kind}
            className={
              "ball-choice " + kind + (selected === kind ? " selected" : "")
            }
            disabled={disabled}
            aria-pressed={selected === kind}
            onClick={() => select(kind)}
            onPointerDown={(e) => onBallPointer(e, kind)}
          >
            <span className="ball-art">
              <img draggable="false" alt="" src={`/balls/${kind}.png`} />
            </span>
            <span className="ball-info">
              <strong>{names[kind]}</strong>
              <small>
                {Math.round(captureRules.base[kind] * 100)}% catch rate
              </small>
            </span>
            {selected === kind && (
              <span className="selection-check">
                <Check size={10} strokeWidth={3.5} />
              </span>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}
