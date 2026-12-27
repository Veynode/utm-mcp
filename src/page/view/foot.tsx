import {
  Camera,
  Check,
  CircleQuestionMark,
  Command,
  FolderDown,
  Images,
  Keyboard,
  MessageSquarePlus,
  Mouse,
  MousePointerClick,
  Pencil,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { type Actions, type Captured, set, type State, useStore } from "../store";
import { Tool } from "./tool";
import { isTouched } from "./touched";

type Props = { actions: Actions };

/** On a narrow phone they share the room there is. */
const TOOL =
  "size-9 min-w-0 shrink rounded-lg aria-pressed:bg-muted pointer-coarse:h-10 pointer-coarse:w-10 in-data-pad:h-11 in-data-pad:w-11";
const WORDY = "h-9 pointer-coarse:h-10";

const Line = () => <Separator orientation="vertical" className="mx-1 my-1.5 max-[359px]:mx-0" />;

function ChatTools({ actions: { screenshot, mode } }: Props) {
  const { isSeen, isCapturing } = useStore();
  const isOff = !isSeen;
  return (
    <>
      <Tool
        label="Take a screenshot"
        className={TOOL}
        disabled={isOff}
        aria-disabled={isCapturing}
        onClick={() => isCapturing || screenshot()}
        data-opens="card"
      >
        {isCapturing ? <Spinner /> : <Camera />}
      </Tool>
      <Tool
        label="Choose something on the screen for the chat"
        className={TOOL}
        disabled={isOff}
        onClick={() => mode("pick")}
        data-opens="pick"
      >
        <MousePointerClick />
      </Tool>
      <Tool
        label="Draw on the screen for the chat"
        className={TOOL}
        disabled={isOff}
        onClick={() => mode("draw")}
        data-opens="draw"
      >
        <Pencil />
      </Tool>
    </>
  );
}

function TypeTool({ actions: { type } }: Props) {
  const { isSeen, isTyping } = useStore();
  return (
    <Tool
      label="Type"
      className={TOOL}
      disabled={!isSeen}
      aria-pressed={isTyping}
      // Else the press would take the focus first.
      onMouseDown={(event) => event.preventDefault()}
      onClick={type}
    >
      <Keyboard />
    </Tool>
  );
}

function ShortcutsTool() {
  const { isSeen } = useStore();
  return (
    <Tool label="Shortcuts" className={TOOL} disabled={!isSeen} onClick={() => set({ sheet: "shortcuts" })}>
      <Command />
    </Tool>
  );
}

const GuideTool = () => (
  <Tool label="How to use" className={TOOL} onClick={() => set({ sheet: "guide" })}>
    <CircleQuestionMark />
  </Tool>
);

function UseTools({ actions }: Props) {
  const { chosen, isPadOn, isSeen } = useStore();
  if (!isPadOn)
    return (
      <>
        {!chosen?.protected && (
          <>
            {isTouched && <TypeTool actions={actions} />}
            <ShortcutsTool />
            {isTouched && <GuideTool />}
            <Line />
          </>
        )}
        <ChatTools actions={actions} />
      </>
    );
  return (
    <>
      <ChatTools actions={actions} />
      <span className="flex-1" />
      <button id="stick" ref={actions.stick} type="button" aria-label="Scroll" disabled={!isSeen}>
        <span>
          <Mouse className="size-4" />
        </span>
      </button>
      <GuideTool />
      <ShortcutsTool />
      <TypeTool actions={actions} />
    </>
  );
}

function PickTools({ actions: { mode } }: Props) {
  const { canPick } = useStore();
  return (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-2 px-2.5 text-sm text-muted-foreground" role="status">
        {canPick ? <MousePointerClick className="size-4 shrink-0" /> : <Spinner className="shrink-0" />}
        <span className="truncate">{canPick ? "Choose something for the chat" : "Reading the screen…"}</span>
      </span>
      <Button variant="secondary" className={WORDY} onClick={() => mode("use")} data-leads-back>
        Cancel
      </Button>
    </>
  );
}

function DrawTools({ actions: { undo, clear, mode, giveDrawing } }: Props) {
  return (
    <>
      <Tool label="Undo" className={TOOL} onClick={undo}>
        <Undo2 />
      </Tool>
      <Tool label="Clear" className={TOOL} onClick={clear}>
        <Trash2 />
      </Tool>
      <Line />
      <Button variant="ghost" className={`${WORDY} in-data-pad:ml-auto`} onClick={() => mode("use")} data-leads-back>
        Cancel
      </Button>
      <Button className={WORDY} onClick={giveDrawing}>
        <Check /> Add to the chat
      </Button>
    </>
  );
}

/** Nothing moves when they come and go: over the foot of the screen, or on a phone over the touchpad, not the screen. */
const FLOATING =
  "pointer-events-none absolute inset-x-0 bottom-full z-10 flex flex-col items-center gap-2 px-3 pb-2 *:pointer-events-auto *:shadow-lg in-data-pad:top-full in-data-pad:bottom-auto in-data-pad:px-4 in-data-pad:pt-2 in-data-pad:pb-0 " +
  // Where the touchpad is too low for it, such as above a keyboard.
  "[@media(width<600px)_and_(height<34rem)]:in-data-pad:fixed [@media(width<600px)_and_(height<34rem)]:in-data-pad:top-auto [@media(width<600px)_and_(height<34rem)]:in-data-pad:bottom-2";
/** Beside a phone's touchpad there is little room, also on its side. */
const CAPTURED =
  "max-sm:flex-1 pointer-coarse:h-10 in-data-pad:min-w-0 in-data-pad:flex-1 in-data-pad:px-1.5 in-data-pad:[&_svg]:hidden";

function CapturedCard({ captured, actions: { give, keep, drop } }: Props & { captured: Captured }) {
  return (
    <Item
      variant="outline"
      role="group"
      aria-label="What was captured"
      className="w-auto max-w-full animate-in bg-background duration-200 fade-in-0 slide-in-from-bottom-2 in-data-pad:w-full"
    >
      <ItemMedia>
        <img src={captured.small} alt="" className="max-h-12 max-w-16 rounded-sm ring-1 ring-foreground/10" />
      </ItemMedia>
      <ItemContent className="min-w-24" role="status">
        <ItemTitle>Screenshot</ItemTitle>
        <ItemDescription>Where is it to go?</ItemDescription>
      </ItemContent>
      <ItemActions className="in-data-pad:order-last in-data-pad:basis-full max-sm:order-last max-sm:basis-full max-[359px]:[&_svg]:hidden">
        <Button className={CAPTURED} onClick={give}>
          <MessageSquarePlus /> Add to the chat
        </Button>
        <Button variant="outline" className={CAPTURED} onClick={keep}>
          <FolderDown /> Save to the Mac
        </Button>
      </ItemActions>
      <Button variant="ghost" size="icon" aria-label="Close" className="pointer-coarse:size-10" onClick={drop}>
        <X />
      </Button>
    </Item>
  );
}

/** It was started by UTM itself, or before this App could do more. */
function Plain({ actions: { restart, stayPlain } }: Props) {
  const { isBusy } = useStore();
  return (
    <Alert className="max-w-lg animate-in duration-200 fade-in-0 slide-in-from-bottom-2">
      <Images />
      <AlertTitle>This is shown in pictures</AlertTitle>
      <AlertDescription className="[@media(height<30rem)]:hidden">
        It was started without a live screen. With one it is quicker, and you can drag and scroll.
      </AlertDescription>
      <div className="col-start-2 mt-1.5 flex gap-2">
        <Button size="sm" className="pointer-coarse:h-10" disabled={isBusy} onClick={restart}>
          Restart with a live screen…
        </Button>
        <Button size="sm" variant="ghost" className="pointer-coarse:h-10" onClick={stayPlain}>
          Not now
        </Button>
      </div>
    </Alert>
  );
}

/** The button that was pressed goes with its row. Whoever uses the keyboard goes on from the one that leads back. */
function useFocusKept(mode: State["mode"], hasCard: boolean) {
  const tools = useRef<HTMLDivElement>(null);
  const last = useRef({ mode, hasCard });
  useEffect(() => {
    const from = last.current;
    last.current = { mode, hasCard };
    const isLeft = from.mode !== mode || (from.hasCard && !hasCard);
    // Somebody who writes in the chat meanwhile keeps the focus there.
    if (!isLeft || !document.hasFocus() || document.activeElement !== document.body) return;
    const opener = from.mode === mode ? "card" : from.mode;
    const next = mode === "use" ? `[data-opens="${opener}"]` : "[data-leads-back]";
    tools.current?.querySelector<HTMLElement>(next)?.focus({ preventScroll: true });
  }, [mode, hasCard]);
  return tools;
}

export function Foot({ actions }: Props) {
  const { mode, captured, isInline, isSeen, isPlain } = useStore();
  const tools = useFocusKept(mode, captured !== undefined);
  const those: Record<typeof mode, ReactNode> = {
    use: <UseTools actions={actions} />,
    pick: <PickTools actions={actions} />,
    draw: <DrawTools actions={actions} />,
  };
  return (
    <>
      <div className={FLOATING}>
        {captured && <CapturedCard key={captured.path} captured={captured} actions={actions} />}
        {isPlain && isSeen && !isInline && <Plain actions={actions} />}
      </div>
      {!isInline && (
        <div
          ref={tools}
          role="toolbar"
          aria-label="Tools"
          className="flex max-w-full items-center gap-1 rounded-xl border bg-background p-1 shadow-sm max-[429px]:gap-0.5 in-data-pad:w-full in-data-pad:gap-0 in-data-pad:border-0 in-data-pad:p-0 in-data-pad:shadow-none"
        >
          {those[mode]}
        </div>
      )}
    </>
  );
}
