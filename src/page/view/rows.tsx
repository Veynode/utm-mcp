import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";

import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Actions, useStore } from "../store";
import { Foot } from "./foot";
import { Keys } from "./keys";
import { Menus } from "./menus";
import { Picker } from "./picker";
import { Sheets } from "./sheets";
import { Words } from "./words";

const one = (selector: string) => document.querySelector(selector)!;

function Rows({ actions }: { actions: Actions }) {
  const { theme, isInline } = useStore();
  // A message takes no touch and no key that is meant for the machine.
  return (
    <TooltipProvider delay={400}>
      {createPortal(
        <>
          <Picker actions={actions} />
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Menus actions={actions} />
          </div>
        </>,
        one("header"),
      )}
      {createPortal(<Words />, one("#words"))}
      {createPortal(<Foot actions={actions} />, one("footer"))}
      {createPortal(<Keys actions={actions} />, one("#keys"))}
      <Sheets actions={actions} />
      <Toaster
        hotkey={[]}
        className="pointer-events-none"
        visibleToasts={1}
        theme={theme}
        position="top-center"
        offset={isInline ? 12 : 60}
        mobileOffset={{ top: isInline ? 12 : 60, left: 0, right: 0 }}
      />
    </TooltipProvider>
  );
}

/** Draws all that is around the screen. The screen itself is not React's: it changes all the time, and is touched. */
export function drawRows(actions: Actions): void {
  createRoot(one("#rows")).render(<Rows actions={actions} />);
}
