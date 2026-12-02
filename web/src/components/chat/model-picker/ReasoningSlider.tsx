import { Slider } from "@base-ui/react/slider";
import type { ReasoningEffort } from "../../../types";

type Props = {
  efforts: ReasoningEffort[];
  value: string | null;
  onChange: (effort: string) => void;
};

const thumbClassName =
  "flex h-4 w-4 items-center justify-center rounded-sm bg-primary-foreground shadow-[0_1px_2px_rgb(0_0_0_/_0.35)] outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";

/**
 * Discrete reasoning-effort slider: one step per configured effort, styled as
 * a compact plate on a filled track.
 */
export default function ReasoningSlider({ efforts, value, onChange }: Props) {
  const selectedIndex = Math.max(
    0,
    efforts.findIndex((effort) => effort.effort === value),
  );
  const current = efforts[selectedIndex];
  const lastIndex = Math.max(efforts.length - 1, 0);

  if (efforts.length < 2) {
    return (
      <div
        role="slider"
        aria-label="Reasoning"
        aria-valuemin={0}
        aria-valuemax={0}
        aria-valuenow={0}
        aria-valuetext={current?.display_name ?? "Default"}
        aria-disabled="true"
        className="w-full"
      >
        <div className="relative flex h-(--h-control-sm) w-full items-center rounded bg-secondary">
          <span className="absolute left-0 h-4 w-4 -translate-x-1/2 rounded-sm bg-primary-foreground shadow-[0_1px_2px_rgb(0_0_0_/_0.35)]" />
        </div>
      </div>
    );
  }

  return (
    <Slider.Root
      value={selectedIndex}
      min={0}
      max={lastIndex}
      step={1}
      onValueChange={(next) => {
        const effort = efforts[next];
        if (effort) onChange(effort.effort);
      }}
      aria-label="Reasoning"
      className="w-full cursor-pointer touch-none select-none"
    >
      <Slider.Control className="relative flex w-full items-center">
        <Slider.Track className="relative h-(--h-control-sm) w-full overflow-hidden rounded bg-secondary">
          {efforts.map((effort, index) => (
            <span
              key={effort.effort}
              aria-hidden="true"
              className="absolute top-1/2 h-2 w-px -translate-x-1/2 -translate-y-1/2 bg-border-3"
              style={{ left: `${(index / lastIndex) * 100}%` }}
            />
          ))}
          <Slider.Indicator className="absolute inset-y-0 left-0 overflow-hidden rounded bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none" />
        </Slider.Track>
        <Slider.Thumb
          className={thumbClassName}
          getAriaValueText={() => current?.display_name ?? "Default"}
        />
      </Slider.Control>
    </Slider.Root>
  );
}
