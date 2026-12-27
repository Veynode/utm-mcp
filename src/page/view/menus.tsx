import {
  AppWindowMac,
  Camera,
  CirclePause,
  EllipsisVertical,
  Fullscreen,
  History,
  Minus,
  Monitor,
  MousePointer2,
  Plus,
  Power,
  RotateCcw,
  Scaling,
  Scan,
  Touchpad,
  TextCursorInput,
  Unplug,
  Usb,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type Actions, set, useStore } from "../store";
import { useBack } from "./back";
import { Tool } from "./tool";
import { isTouched } from "./touched";

type Props = { actions: Actions };

/** Those that nearly every system has. */
const SIZES = [
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
];

function SizeRows({ actions: { zoom, resize } }: Props) {
  const { isSeen, isLive, chosen, zoom: size } = useStore();
  return (
    <>
      <DropdownMenuCheckboxItem
        disabled={!isSeen}
        checked={size === "fit"}
        onCheckedChange={() => zoom("fit")}
        closeOnClick
      >
        <Fullscreen /> Fit
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem disabled={!isSeen} checked={size === 1} onCheckedChange={() => zoom(1)} closeOnClick>
        <Scan /> Actual size
      </DropdownMenuCheckboxItem>
      {isLive && !chosen?.protected && (
        <DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>The machine’s own screen</DropdownMenuLabel>
          <DropdownMenuItem disabled={!isSeen} onClick={() => resize()}>
            <Scaling /> As large as it is here
          </DropdownMenuItem>
          {SIZES.map((one) => (
            <DropdownMenuItem key={one.width} disabled={!isSeen} onClick={() => resize(one)}>
              <Monitor /> {one.width} × {one.height}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      )}
    </>
  );
}

/** With a touchpad two fingers on the screen do that. */
function Size({ actions }: Props) {
  const { zoom } = actions;
  const { isSeen, scale } = useStore();
  const back = useBack();
  return (
    <ButtonGroup aria-label="Zoom" className="max-sm:hidden">
      <Tool
        label="Zoom out"
        side="bottom"
        variant="outline"
        disabled={!isSeen}
        className="pointer-coarse:size-10"
        onClick={() => zoom("out")}
      >
        <Minus />
      </Tool>
      <DropdownMenu modal={false} onOpenChange={back.note}>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              aria-label={`Size: ${isSeen ? `${Math.round(scale * 100)}%` : "fit"}`}
              className="w-14 px-0 tabular-nums pointer-coarse:h-10"
            />
          }
        >
          {isSeen ? `${Math.round(scale * 100)}%` : "Fit"}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56" finalFocus={back.to}>
          <SizeRows actions={actions} />
        </DropdownMenuContent>
      </DropdownMenu>
      <Tool
        label="Zoom in"
        side="bottom"
        variant="outline"
        disabled={!isSeen}
        className="pointer-coarse:size-10"
        onClick={() => zoom("in")}
      >
        <Plus />
      </Tool>
    </ButtonGroup>
  );
}

function ViewRows({ actions }: Props) {
  const { isSeen, isPadOn, wantsPad, chosen } = useStore();
  const { zoom, byPad } = actions;
  const canPad = isTouched && !chosen?.protected;
  return (
    <>
      {!isPadOn && (
        <DropdownMenuGroup className="sm:hidden">
          <DropdownMenuLabel>View</DropdownMenuLabel>
          <DropdownMenuItem disabled={!isSeen} closeOnClick={false} onClick={() => zoom("in")}>
            <Plus /> Zoom in
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!isSeen} closeOnClick={false} onClick={() => zoom("out")}>
            <Minus /> Zoom out
          </DropdownMenuItem>
          <SizeRows actions={actions} />
          <DropdownMenuSeparator />
        </DropdownMenuGroup>
      )}
      {canPad && (
        <>
          <DropdownMenuRadioGroup
            value={wantsPad ? "pad" : "screen"}
            onValueChange={(next: string) => byPad(next === "pad")}
          >
            <DropdownMenuLabel>Fingers</DropdownMenuLabel>
            <DropdownMenuRadioItem value="pad" closeOnClick>
              <Touchpad /> Use a touchpad
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="screen" closeOnClick>
              <MousePointer2 /> Touch the screen
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
        </>
      )}
    </>
  );
}

function MachineRows({ actions: { power, shutDown, turnOff, restart, openSnapshots, openDevices } }: Props) {
  const { chosen, isBusy, isAsked, isSeen } = useStore();
  const isOff = !chosen || chosen.status === "stopped" || isBusy;
  // It may only be looked at.
  const isLocked = isOff || chosen.protected;
  const isIdle = isLocked || isAsked || chosen.status !== "started";
  return (
    <>
      {!chosen?.protected && (
        <>
          <DropdownMenuItem disabled={!isSeen} onClick={() => set({ sheet: "text" })}>
            <TextCursorInput /> Type a text…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuGroup>
        <DropdownMenuLabel>Snapshots</DropdownMenuLabel>
        <DropdownMenuItem disabled={isBusy || chosen?.protected} onClick={() => power("snapshot")}>
          <Camera /> Take a snapshot
        </DropdownMenuItem>
        <DropdownMenuItem disabled={isBusy || chosen?.protected} onClick={openSnapshots}>
          <History /> Roll back…
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>Virtual machine</DropdownMenuLabel>
        <DropdownMenuItem disabled={isOff} onClick={() => power("window")}>
          <AppWindowMac /> Show UTM’s window
        </DropdownMenuItem>
        <DropdownMenuItem disabled={isBusy || chosen?.protected} onClick={openDevices}>
          <Usb /> USB, discs and sharing…
        </DropdownMenuItem>
        <DropdownMenuItem disabled={isIdle} onClick={() => power("pause")}>
          <CirclePause /> Pause
        </DropdownMenuItem>
        <DropdownMenuItem disabled={isIdle} onClick={restart}>
          <RotateCcw /> Restart…
        </DropdownMenuItem>
        <DropdownMenuItem disabled={isIdle} onClick={shutDown}>
          <Power /> Shut down
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" disabled={isLocked} onClick={turnOff}>
          <Unplug /> Turn off…
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </>
  );
}

/** A press beside an open menu does what it does without one, so that nothing on the screen has to be pressed twice. */
export function Menus({ actions }: Props) {
  const { chosen, isPadOn } = useStore();
  const back = useBack();
  return (
    <>
      {!isPadOn && <Size actions={actions} />}
      <DropdownMenu modal={false} onOpenChange={back.note}>
        <DropdownMenuTrigger
          disabled={!chosen}
          render={<Button variant="ghost" size="icon" aria-label="More" className="pointer-coarse:size-10" />}
        >
          <EllipsisVertical />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64" finalFocus={back.to}>
          <ViewRows actions={actions} />
          <MachineRows actions={actions} />
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
