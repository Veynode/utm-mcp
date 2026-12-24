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
    const picture = $.NSBitmapImageRep.imageRepWithData($.NSData.dataWithContentsOfFile(path));
    const options = $({ NSImageCompressionFactor: 0.75 });
    picture.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, options).writeToFileAtomically(to, true);
  },
  isOpen: () => utm.running(),
  windows: () => (utm.running() ? utm.windows.id() : []),
  // Those of a machine, and new ones that have no name of their own yet. A window that is closed may turn its machine
  // off. One that is not seen does nothing to it.
  hide: ({ vm, before }) => {
    if (!utm.running()) return { hid: [], own: [] };
    const name = nameOf(vm);
    const [ids, names, seen] = [utm.windows.id(), utm.windows.name(), utm.windows.visible()];
    const own = ids.filter((_, at) => names[at] === name);
    const isNew = (id, at) => names[at] === "UTM" && !before.includes(id);
    const hid = ids.filter((id, at) => seen[at] && (own.includes(id) || isNew(id, at)));
    for (const id of hid) utm.windows.byId(id).visible = false;
    return { hid, own };
  },
  see: ({ ids }) => {
    for (const id of ids) utm.windows.byId(id).visible = true;
  },
  window: ({ vm }) => {
    const name = utm.virtualMachines.byId(vm).name();
    for (const one of utm.windows().filter((one) => one.name() === name)) one.visible = true;
    utm.activate();
  },
  settings: ({ vm }) => {
    const { qemuAdditionalArguments = [], displays = [] } = utm.virtualMachines.byId(vm).configuration();
    return {
      args: qemuAdditionalArguments.map(({ argumentString }) => argumentString),
      hardware: displays.map(({ hardware }) => hardware ?? ""),
    };
  },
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
    // Only ASCII comes: `JSON.stringify` of names and numbers that are no more than that.
    rest += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
    const lines = rest.split("\n");
    rest = lines.pop();
    for (const line of lines)
      output.writeData($(`${JSON.stringify(answer(line))}\n`).dataUsingEncoding($.NSUTF8StringEncoding));
  }
}
