import { History } from "lucide-react";
import { type ReactNode, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { type Combo, GROUPS, MORE_KEYS, nameOf, nameOfHeld, nameOfKey, SHORTCUTS } from "../shortcuts";
import type { Snapshot } from "../../messages";
import { isMacHere } from "../keys";
import { type Actions, type State, set, useStore } from "../store";
import { Devices } from "./devices";
import { isTouched } from "./touched";

type Props = { actions: Actions };

const BY_TOUCH = [
  ["Click", "Tap"],
  ["Right click", "Hold, then let go"],
  ["Scroll", "Move one finger"],
  ["Drag", "Hold, then move"],
  ["Zoom", "Pinch the screen"],
] as const;
const byPad = (isLive: boolean) => [
  ["Move the pointer", "One finger on the touchpad"],
  ["Click", "Tap, or press Click"],
  ["Right click", "Tap with two fingers, or press Right click"],
  ["Scroll", "Two fingers, or hold the stick"],
  ["Drag", "Tap, then hold and move, or hold Click and move"],
  ["Zoom", "Pinch the screen"],
  // Clicked by UTM itself it has no key with it.
  ["Use Ctrl and others", isLive ? "Tap it, then a key or Click" : "Tap it, then a key"],
];

const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{children}</h3>
);

function Shortcuts({ actions: { shortcut, key }, close }: Props & { close: () => void }) {
  const { system, isPadOn } = useStore();
  // The row at the foot has the first two already.
  const names = ["MetaLeft", ...(isPadOn ? [] : ["Escape", "Tab"]), ...MORE_KEYS];
  return (
    <div className="flex flex-col gap-4">
      {GROUPS.map((group) => (
        <section key={group}>
          <Heading>{group}</Heading>
          <div className="grid grid-cols-2 gap-1.5">
            {SHORTCUTS.filter((one) => one.group === group && one.combos[system]).map((one) => (
              <Button
                key={one.id}
                variant="outline"
                className="h-9 min-w-0 justify-between px-2.5 font-normal pointer-coarse:h-11"
                onClick={() => {
                  close();
                  shortcut(one);
                }}
              >
                <span className="truncate">{one.label}</span>
                <Kbd>{nameOf(system, one.combos[system] as Combo)}</Kbd>
              </Button>
            ))}
          </div>
        </section>
      ))}
      <section>
        <Heading>Keys</Heading>
        <div className="grid grid-cols-6 gap-1.5">
          {names.map((name) => (
            <Button
              key={name}
              variant="outline"
              className="h-9 px-0 font-normal pointer-coarse:h-11"
              onClick={() => {
                close();
                key(name);
              }}
            >
              {name === "MetaLeft" ? nameOfHeld(system, "windows") : nameOfKey(name)}
            </Button>
          ))}
        </div>
      </section>
      {!isTouched && (
        <p className="text-muted-foreground">
          The keys go to the machine while its screen has a ring. <Kbd>Ctrl</Kbd> <Kbd>{isMacHere ? "⌥" : "Alt"}</Kbd>{" "}
          <Kbd>Esc</Kbd> leaves it.
        </p>
      )}
    </div>
  );
}

const Guide = ({ rows }: { rows: readonly (readonly string[])[] }) => (
  <dl className="flex flex-col divide-y">
    {rows.map(([what, how]) => (
      <div key={what} className="flex justify-between gap-6 py-2.5 first:pt-0 last:pb-0">
        <dt className="font-medium">{what}</dt>
        <dd className="text-right text-muted-foreground">{how}</dd>
      </div>
    ))}
  </dl>
);

/** Such as 27 Dec 2026, 14:05. What UTM has no time of has none. */
function dateOf({ created }: Snapshot): string | undefined {
  const date = new Date(created ?? "");
  return Number.isNaN(date.getTime())
    ? undefined
    : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}
function about(one: Snapshot): string {
  if (one.dataMissing) return "Its data is gone, so it cannot be used";
  const holds =
    one.includesRunningState === undefined
      ? undefined
      : one.includesRunningState
        ? "With what was open"
        : "The disks only";
  return [dateOf(one), holds].filter(Boolean).join(" · ");
}

function Snapshots({ actions: { rollBack }, close }: Props & { close: () => void }) {
  const { snapshots } = useStore();
  if (typeof snapshots === "string")
    return (
      <p className="wrap-anywhere text-muted-foreground" role="alert">
        {snapshots}
      </p>
    );
  if (!snapshots?.length)
    return (
      <p className="flex items-center gap-2 text-muted-foreground" role="status">
        {snapshots ? (
          "There is no snapshot yet."
        ) : (
          <>
            <Spinner /> Asking UTM…
          </>
        )}
      </p>
    );
  return (
    <div className="flex flex-col gap-1.5">
      {snapshots.map((one) => (
        <Button
          key={one.id}
          variant="outline"
          disabled={one.dataMissing}
          className="h-auto min-h-9 min-w-0 justify-start gap-2.5 py-1.5 font-normal pointer-coarse:min-h-11"
          onClick={() => {
            close();
            rollBack(one);
          }}
        >
          <History className="text-muted-foreground" />
          <span className="flex min-w-0 flex-col items-start">
            <span className="line-clamp-2 text-left wrap-anywhere whitespace-normal">{one.name}</span>
            <span className="max-w-full truncate text-xs text-muted-foreground">{about(one)}</span>
          </span>
        </Button>
      ))}
    </div>
  );
}

/** A paste goes to the clipboard of the machine, which has something else. */
function Text({ actions: { write }, close }: Props & { close: () => void }) {
  const { chosen, isSeen } = useStore();
  const [text, setText] = useState("");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        close();
        write(text);
      }}
    >
      <Textarea
        aria-label="The text"
        aria-describedby="where-to"
        value={text}
        onChange={({ target }) => setText(target.value)}
        className="max-h-60 min-h-28 max-sm:text-base"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
      />
      <p id="where-to" className="wrap-anywhere text-muted-foreground">
        It is typed where the cursor of “{chosen?.name}” is, key by key. Paste here what you copied on this device.
      </p>
      <Button type="submit" className="self-end pointer-coarse:h-11" disabled={text === "" || !isSeen}>
        {isSeen ? "Type it" : "Not connected"}
      </Button>
    </form>
  );
}

const TITLES: Record<NonNullable<State["sheet"]>, string> = {
  shortcuts: "Shortcuts",
  guide: "How to use it",
  text: "Type a text",
  snapshots: "Roll back to",
  devices: "Devices and sharing",
};
/** From its foot on a phone. */
const FROM_FOOT =
  "max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none max-sm:data-closed:zoom-out-100 max-sm:data-closed:slide-out-to-bottom max-sm:data-open:zoom-in-100 max-sm:data-open:slide-in-from-bottom";

/** What opens over the page. */
export function Sheets({ actions }: Props) {
  const { sheet, question, isPadOn, isLive } = useStore();
  const close = () => set({ sheet: undefined });
  // What is typed next is for the machine again.
  const back = () => (isTouched ? true : document.querySelector<HTMLElement>("#screen canvas"));
  return (
    <>
      <Dialog open={sheet !== undefined} onOpenChange={(open) => open || close()}>
        <DialogContent
          finalFocus={back}
          className={`max-h-[min(85dvh,40rem)] grid-rows-[auto_minmax(0,1fr)] gap-3 p-0 sm:max-w-lg ${FROM_FOOT}`}
        >
          <DialogHeader className="px-4 pt-4">
            <DialogTitle>{sheet && TITLES[sheet]}</DialogTitle>
          </DialogHeader>
          <div className="overflow-y-auto overscroll-contain px-4 pb-[max(1rem,var(--bottom,0px))]">
            {sheet === "shortcuts" && <Shortcuts actions={actions} close={close} />}
            {sheet === "guide" && (
              <Guide rows={isPadOn ? byPad(isLive) : BY_TOUCH.filter(([what]) => isLive || what !== "Drag")} />
            )}
            {sheet === "text" && <Text actions={actions} close={close} />}
            {sheet === "snapshots" && <Snapshots actions={actions} close={close} />}
            {sheet === "devices" && <Devices actions={actions} />}
          </div>
        </DialogContent>
      </Dialog>
      <AlertDialog open={question !== undefined} onOpenChange={(open) => open || set({ question: undefined })}>
        <AlertDialogContent finalFocus={back} className="max-w-[calc(100%-2rem)]">
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">{question?.title}</AlertDialogTitle>
            <AlertDialogDescription>{question?.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="pointer-coarse:h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant={question?.isCalm ? "default" : "destructive"}
              className="pointer-coarse:h-11"
              onClick={() => {
                set({ question: undefined });
                question?.run();
              }}
            >
              {question?.label}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
