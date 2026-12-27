import { ChevronsUpDown, Lock, Monitor, ShieldOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Machine } from "../../messages";
import { type Actions, set, useStore } from "../store";
import { useBack } from "./back";

const stateOf = ({ status }: Machine) =>
  status === "stopped" ? "Off" : status === "started" ? "On" : `${status[0]?.toUpperCase()}${status.slice(1)}`;
const isOff = ({ status }: Machine) => status === "stopped";

function Rows({ label, machines }: { label: string; machines: Machine[] }) {
  if (machines.length === 0) return null;
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      {machines.map((one) => (
        <DropdownMenuRadioItem key={one.id} value={one.id} closeOnClick>
          <Monitor />
          <span className="line-clamp-2 wrap-anywhere">{one.name}</span>
          <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            {one.protected && <Lock aria-label="Look only" className="size-3" />}
            {!isOff(one) && one.status !== "started" && <span>{stateOf(one)}</span>}
          </span>
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuGroup>
  );
}

/** Which machine is shown, with those there are behind it. */
export function Picker({ actions: { choose, refresh } }: { actions: Actions }) {
  const { machines, chosen, isChoosing, isSeen } = useStore();
  const back = useBack();
  const marks = [
    chosen?.protected && ([Lock, "Look only"] as const),
    chosen?.isPassing && !isOff(chosen) && ([ShieldOff, "Keeps no changes"] as const),
  ].filter((mark) => !!mark);
  const status = chosen && !isSeen && (chosen.status !== "started" || marks.length === 0) && stateOf(chosen);
  const state = [status, ...marks.map(([, words]) => words)].filter(Boolean).join(", ");
  return (
    <DropdownMenu
      modal={false}
      open={isChoosing}
      onOpenChange={(open) => {
        back.note(open);
        set({ isChoosing: open });
        if (open) refresh();
      }}
    >
      <DropdownMenuTrigger
        disabled={machines.length === 0}
        render={
          <Button
            variant="ghost"
            aria-label={`Virtual machine: ${chosen?.name ?? "none"}${state && `, ${state}`}`}
            className="min-w-0 shrink justify-start px-2 pointer-coarse:h-10"
          />
        }
      >
        <span className="relative">
          <Monitor />
          {isSeen && (
            <span className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-emerald-500 ring-2 ring-background" />
          )}
        </span>
        <span className="min-w-0 truncate">
          {chosen?.name ?? (machines.length === 0 ? "UTM" : "Choose a virtual machine")}
        </span>
        {state && (
          <span className="flex shrink-0 items-center gap-1.5 font-normal text-muted-foreground">
            {status}
            {marks.map(([Icon, words]) => (
              <span key={words} className="flex items-center gap-1" title={words}>
                <Icon className="size-3.5 sm:hidden" />
                <span className="max-sm:hidden">{words}</span>
              </span>
            ))}
          </span>
        )}
        {machines.length > 0 && <ChevronsUpDown className="text-muted-foreground" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent finalFocus={back.to} className="w-72 max-w-[calc(100vw-1rem)]">
        <DropdownMenuRadioGroup
          value={chosen?.id ?? null}
          onValueChange={(id: string) => {
            const next = machines.find((one) => one.id === id);
            if (next) choose(next);
          }}
        >
          <Rows label="On" machines={machines.filter((one) => !isOff(one))} />
          <Rows label="Off" machines={machines.filter(isOff)} />
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
