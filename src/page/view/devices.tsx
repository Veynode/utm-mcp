import { Disc3, FolderOpen, Usb as UsbIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { Devices as All, System } from "../../messages";
import { isFar } from "../screen";
import { type Actions, useStore } from "../store";

type Props = { actions: Actions };

const FIELD =
  "h-8 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2.5 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 max-sm:text-base pointer-coarse:h-11 dark:bg-input/30";
const BUTTON = "pointer-coarse:h-11";

function Part({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
      {note && <p className="text-muted-foreground">{note}</p>}
    </section>
  );
}

function Row({
  icon,
  name,
  about,
  children,
}: {
  icon: ReactNode;
  name: string;
  about?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center gap-2.5 rounded-lg border px-2.5 py-1.5 [&_svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground">
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="line-clamp-2 wrap-anywhere">{name}</span>
        {about && <span className="truncate text-xs text-muted-foreground">{about}</span>}
      </span>
      {children}
    </div>
  );
}

/** On the Mac its own window for that opens. From elsewhere nobody would see it, so the path is written. */
function Choose({
  what,
  label,
  actions,
  onPath,
}: Props & { what: "disc" | "folder"; label: string; onPath: (path: string) => Promise<boolean> }) {
  const { isChanging } = useStore();
  const [path, setPath] = useState("");
  const [isWriting, setWriting] = useState(false);
  const id = useId();
  if (!isWriting)
    return (
      <Button
        variant="outline"
        className={`${BUTTON} self-start`}
        disabled={isChanging}
        onClick={() => (isFar() ? setWriting(true) : actions.choosePath(what, onPath))}
      >
        {label}
      </Button>
    );
  return (
    <form
      className="flex w-full flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        // What was mistyped is still there.
        void onPath(path).then((isDone) => isDone && setWriting(false));
      }}
    >
      <label htmlFor={id}>{what === "disc" ? "Where the image is on the Mac" : "Where the folder is on the Mac"}</label>
      <span className="flex gap-1.5">
        <input
          id={id}
          className={FIELD}
          value={path}
          onChange={({ target }) => setPath(target.value)}
          placeholder={what === "disc" ? "~/Downloads/ubuntu.iso" : "~/Documents/Shared"}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
        />
        <Button type="submit" className={BUTTON} disabled={isChanging || path.trim() === ""}>
          Use it
        </Button>
      </span>
    </form>
  );
}

function UsbPart({ all: { usb }, actions: { connectUsb } }: Props & { all: All }) {
  const { chosen, isChanging } = useStore();
  if (chosen?.status !== "started")
    return <Part title="USB devices" note="Start it first, to connect one of the Mac." />;
  if (usb.length === 0) return <Part title="USB devices" note="UTM finds none that this machine can have." />;
  return (
    <Part title="USB devices" note="While the machine has one, the Mac does not.">
      {usb.map((one) => (
        <Row key={one.id} icon={<UsbIcon />} name={one.name} about={one.maker === one.name ? undefined : one.maker}>
          <Button
            variant={one.isConnected ? "secondary" : "outline"}
            className={BUTTON}
            disabled={isChanging}
            aria-label={`${one.isConnected ? "Disconnect" : "Connect"} ${one.name}`}
            onClick={() => connectUsb(one)}
          >
            {one.isConnected ? "Disconnect" : "Connect"}
          </Button>
        </Row>
      ))}
    </Part>
  );
}

function DiscPart({ all: { discs }, actions }: Props & { all: All }) {
  const { chosen } = useStore();
  const isOff = chosen?.status === "stopped";
  if (discs.length === 0) return <Part title="Discs" note="It has no drive for a disc." />;
  return (
    <Part
      title="Discs"
      note={isOff ? undefined : "Shut it down to change one here. In UTM’s own window that also works while it runs."}
    >
      {discs.map(({ image }, at) => (
        <div key={at} className="flex flex-col gap-1.5">
          <Row
            icon={<Disc3 />}
            name={image?.split("/").at(-1) ?? "Empty"}
            about={discs.length > 1 ? `Drive ${at + 1}` : undefined}
          />
          {isOff && (
            <Choose
              what="disc"
              label={image === undefined ? "Put one in…" : "Change it…"}
              actions={actions}
              onPath={(path) => actions.change({ disc: at + 1, path })}
            />
          )}
        </div>
      ))}
    </Part>
  );
}

/** Where the machine has the folder. */
function whereOf(sharing: string, system: System): string {
  if (sharing === "apple") return "In the machine it is in /Volumes/My Shared Files.";
  if (sharing === "VirtFS") return "In the machine: sudo mount -t 9p -o trans=virtio share /mnt";
  if (system === "windows") return "In the machine it is a network drive, once UTM’s guest tools are installed.";
  return "In the machine open dav://localhost:9843 in its file manager. This needs spice-webdavd there.";
}

function FolderPart({ all: { sharing, folder }, actions }: Props & { all: All }) {
  const { chosen, isChanging, system } = useStore();
  const isOff = chosen?.status === "stopped";
  if (sharing === "none" && !isOff)
    return <Part title="Shared folder" note="Sharing is off in its settings. Shut it down to share a folder here." />;
  return (
    <Part
      title="Shared folder"
      note={
        <>
          {folder !== undefined && whereOf(sharing, system)}{" "}
          {!isOff && "What you change here counts from its next start."}
        </>
      }
    >
      {folder !== undefined && (
        <Row icon={<FolderOpen />} name={folder}>
          <Button
            variant="outline"
            className={BUTTON}
            disabled={isChanging}
            onClick={() => void actions.change({ folder: null })}
          >
            Stop sharing
          </Button>
        </Row>
      )}
      <Choose
        what="folder"
        label={folder === undefined ? "Share a folder of the Mac…" : "Share another one…"}
        actions={actions}
        onPath={(path) => actions.change({ folder: path })}
      />
    </Part>
  );
}

/** What UTM's own window has in its toolbar for that. */
export function Devices({ actions }: Props) {
  const { devices, isChanging } = useStore();
  if (typeof devices === "string")
    return (
      <p className="wrap-anywhere text-muted-foreground" role="alert">
        {devices}
      </p>
    );
  if (!devices)
    return (
      <p className="flex items-center gap-2 text-muted-foreground" role="status">
        <Spinner /> Asking UTM…
      </p>
    );
  return (
    <div className="flex flex-col gap-5" aria-busy={isChanging}>
      <UsbPart all={devices} actions={actions} />
      <DiscPart all={devices} actions={actions} />
      <FolderPart all={devices} actions={actions} />
    </div>
  );
}
