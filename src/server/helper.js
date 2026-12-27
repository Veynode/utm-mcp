// Runs in `osascript -l JavaScript` for as long as somebody watches: it takes a line of JSON for each thing that UTM is
// to do, and answers with a line. To start one for each would take longer than what it does.
ObjC.import("AppKit");

const utm = Application("UTM");
const input = $.NSFileHandle.fileHandleWithStandardInput;
const output = $.NSFileHandle.fileHandleWithStandardOutput;

const deeds = {
  // Asking a program that is not there would start it.
  status: ({ vm }) => (utm.running() ? utm.virtualMachines.byId(vm).status() : "stopped"),
  picture: ({ vm, path }) => {
    if (!utm.running()) throw new Error("UTM is not running");
    utm.captureScreen(utm.virtualMachines.byId(vm), { to: Path(path) });
  },
  jpeg: ({ path, to }) => {
    // osascript never gives back what it read, so the file is only mapped (1) and not read.
    const picture = $.NSBitmapImageRep.imageRepWithData($.NSData.dataWithContentsOfFileOptionsError(path, 1, null));
    const options = $({ NSImageCompressionFactor: 0.75 });
    picture.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, options).writeToFileAtomically(to, true);
  },
  isOpen: () => utm.running(),
  // Null: it is not open.
  states: () => {
    if (!utm.running()) return null;
    const all = utm.virtualMachines;
    return { ids: all.id(), names: all.name(), states: all.status() };
  },
  // In the same order.
  backends: () => utm.virtualMachines.backend(),
  // Those that the person sees.
  windows: () => {
    if (!utm.running()) return [];
    const seen = utm.windows.visible();
    return utm.windows.id().filter((_, at) => seen[at]);
  },
  // Those of a machine, and those that have no name of their own yet, but none of before. A window that is closed may turn its machine
  // off. One that is not seen does nothing to it.
  hide: ({ vm, before }) => {
    if (!utm.running()) return { hid: [], own: [] };
    const name = nameOf(vm);
    const [ids, names, seen] = [utm.windows.id(), utm.windows.name(), utm.windows.visible()];
    const own = ids.filter((_, at) => names[at] === name);
    const isIts = (id, at) => own.includes(id) || names[at] === "UTM";
    const hid = ids.filter((id, at) => seen[at] && !before.includes(id) && isIts(id, at));
    for (const id of hid) utm.windows.byId(id).visible = false;
    return { hid, own };
  },
  see: ({ ids }) => {
    for (const id of ids) utm.windows.byId(id).visible = true;
  },
  window: ({ vm }) => {
    if (!utm.running()) throw new Error("UTM is not running");
    const name = utm.virtualMachines.byId(vm).name();
    for (const one of utm.windows().filter((one) => one.name() === name)) one.visible = true;
    utm.activate();
  },
  settings: ({ vm }) => {
    if (!utm.running()) throw new Error("UTM is not running");
    const { qemuAdditionalArguments = [], displays = [] } = utm.virtualMachines.byId(vm).configuration();
    return {
      args: qemuAdditionalArguments.map(({ argumentString }) => argumentString),
      hardware: displays.map(({ hardware }) => hardware ?? ""),
    };
  },
  // UTM has no USB devices to tell of while no machine runs that may have one.
  devices: ({ vm }) => {
    const all = utm.usbDevices;
    const [ids, names, makers] = [all.id(), all.name(), all.manufacturerName()];
    const one = utm.virtualMachines.byId(vm);
    const [folder = null] = one.registry();
    const { directoryShareMode, drives = [] } = one.configuration();
    return {
      usb: ids.map((id, at) => ({ id, name: names[at], maker: makers[at] })),
      folder: folder && String(folder),
      discs: drives.filter(({ removable }) => removable).map(({ source }) => (source ? String(source) : null)),
      sharing: directoryShareMode ?? null,
    };
  },
  // The newest first.
  snapshots: ({ vm }) => {
    const all = utm.virtualMachines.byId(vm).snapshots;
    const [ids, names, dates] = [all.id(), all.name(), all.creationDate()];
    const [states, losses] = [all.includesRunningState(), all.dataMissing()];
    return ids.map((id, at) => ({
      id,
      name: names[at],
      created: dates[at]?.toISOString(),
      includesRunningState: states[at],
      dataMissing: losses[at],
    }));
  },
  usb: ({ vm, usb, on }) => {
    const one = utm.usbDevices.byId(usb);
    if (on) utm.connect(one, { to: utm.virtualMachines.byId(vm) });
    else utm.disconnect(one);
  },
  share: ({ vm, path }) =>
    utm.updateRegistry(utm.virtualMachines.byId(vm), { with: path === null ? [] : [Path(path)] }),
  click: ({ vm, at, button }) => utm.inputMouseClick(utm.virtualMachines.byId(vm), { at, withMouseButton: button }),
  codes: ({ vm, codes }) => utm.inputScanCode(utm.virtualMachines.byId(vm), { codes }),
};

/** Of one that is told by its name, or is not there yet, that is the name. */
function nameOf(vm) {
  try {
    return utm.virtualMachines.byId(vm).name();
  } catch {
    return vm;
  }
}

function answer(line) {
  try {
    const asked = JSON.parse(line);
    return { done: deeds[asked.do](asked) ?? null };
  } catch (error) {
    return { failed: String(error.message ?? error), number: error.errorNumber };
  }
}

// osascript calls it by this name.
// eslint-disable-next-line no-unused-vars
function run() {
  let rest = "";
  for (;;) {
    const data = input.availableData;
    if (Number(data.length) === 0) return;
    // Only ASCII comes (`helper.ts`).
    rest += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
    const lines = rest.split("\n");
    rest = lines.pop();
    for (const line of lines)
      output.writeData($(`${JSON.stringify(answer(line))}\n`).dataUsingEncoding($.NSUTF8StringEncoding));
  }
}
