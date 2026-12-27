import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CornerDownLeft, Delete } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { Held } from "../../messages";
import { nameOfHeld } from "../shortcuts";
import { type Actions, useStore } from "../store";

const HELD: Held[] = ["control", "alt", "shift", "windows"];
/** A Mac has only signs for them. */
const ON_A_MAC: Partial<Record<Held, string>> = {
  control: "Control",
  alt: "Option",
  shift: "Shift",
  windows: "Command",
};
const KEYS: [key: string, label: string, sign: ReactNode][] = [
  ["ArrowLeft", "Left", <ArrowLeft />],
  ["ArrowUp", "Up", <ArrowUp />],
  ["ArrowDown", "Down", <ArrowDown />],
  ["ArrowRight", "Right", <ArrowRight />],
  ["Enter", "Return", <CornerDownLeft />],
  ["Backspace", "Backspace", <Delete />],
];

const Key = (button: ComponentProps<typeof Button>) => (
  <Button
    variant="outline"
    className="h-10 min-w-11 px-3 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
    {...button}
  />
);

/** The keys that the keyboard of a phone does not have. */
export function Keys({ actions: { key, hold, shortcut, zoom } }: { actions: Actions }) {
  const { isPadOn, isSeen, system, held, recent, zoom: size } = useStore();
  if (!isPadOn) return null;
  const isOff = !isSeen;
  return (
    <>
      {size !== "fit" && (
        <Key aria-label="Show the whole screen" onClick={() => zoom("fit")}>
          1×
        </Key>
      )}
      <Key disabled={isOff} onClick={() => key("Escape")}>
        Esc
      </Key>
      <Key disabled={isOff} onClick={() => key("Tab")}>
        Tab
      </Key>
      {HELD.map((one) => (
        <Key
          key={one}
          aria-label={system === "mac" ? ON_A_MAC[one] : undefined}
          disabled={isOff}
          aria-pressed={held.includes(one)}
          onClick={() => hold(one)}
        >
          {nameOfHeld(system, one)}
        </Key>
      ))}
      {KEYS.map(([name, label, sign]) => (
        <Key key={name} aria-label={label} disabled={isOff} onClick={() => key(name)}>
          {sign}
        </Key>
      ))}
      {recent.map((one) => (
        <Key key={one.id} variant="ghost" disabled={isOff} onClick={() => shortcut(one)}>
          {one.label}
        </Key>
      ))}
    </>
  );
}
