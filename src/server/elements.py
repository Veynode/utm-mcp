# Runs in a Linux guest, as the person whose desktop it is: finds controls by what accessibility (AT-SPI) tells of them,
# and does something with one. It takes what is wanted as JSON in base64, and answers with a line of JSON.
import base64, ctypes, json, os, re, sys, time

MOST_NODES = 6000
MOST_CHILDREN = 400
MOST_SECONDS = 12
CALL_MS = 2000
A11Y = "org.a11y.atspi."
ROOT = "/org/a11y/atspi/accessible/root"
STATES = {4: "checked", 10: "expanded", 12: "focused", 20: "pressed", 23: "selected"}
EDITABLE, ENABLED, SENSITIVE, SHOWING = 7, 8, 24, 25
# As Windows and macOS call them, for which the tool was made first.
ALSO = {
    "edit": ["entry", "text", "passwordtext"],
    "textfield": ["entry", "text", "passwordtext"],
    "textarea": ["text"],
    "statictext": ["label"],
    "text": ["text", "label", "entry"],
    "hyperlink": ["link"],
    "tab": ["pagetab"],
    "tabitem": ["pagetab"],
    "window": ["frame", "dialog", "window", "alert"],
    "popupbutton": ["combobox"],
    "image": ["icon", "image"],
    "cell": ["tablecell"],
}


class Failed(Exception):
    pass


try:
    from gi.repository import Gio, GLib
except ImportError:
    print(json.dumps({"failed": "python"}))
    sys.exit()


def plain(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def is_kind(role, wanted):
    role, wanted = plain(role), plain(wanted)
    return role in ALSO.get(wanted, []) or role.endswith(wanted)


class Bus:
    """Many questions are on their way at once: one after the other would take as long as the screen has things."""

    def __init__(self):
        session = Gio.bus_get_sync(Gio.BusType.SESSION)
        try:
            flags = Gio.DBusCallFlags.NONE
            address = session.call_sync(
                "org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus", "GetAddress", None, None, flags, CALL_MS * 3
            ).unpack()[0]
            # Some programs tell nothing until somebody listens.
            on = GLib.Variant("(ssv)", ("org.a11y.Status", "IsEnabled", GLib.Variant("b", True)))
            self.was_on = session.call_sync(
                "org.a11y.Bus", "/org/a11y/bus", "org.freedesktop.DBus.Properties", "Get",
                GLib.Variant("(ss)", ("org.a11y.Status", "IsEnabled")), None, flags, CALL_MS,
            ).unpack()[0]
            if not self.was_on:
                session.call_sync(
                    "org.a11y.Bus", "/org/a11y/bus", "org.freedesktop.DBus.Properties", "Set", on, None, flags, CALL_MS
                )
        except GLib.Error:
            raise Failed("service")
        kind = Gio.DBusConnectionFlags
        self.bus = Gio.DBusConnection.new_for_address_sync(
            address, kind.AUTHENTICATION_CLIENT | kind.MESSAGE_BUS_CONNECTION, None, None
        )
        self.loop = GLib.MainLoop()
        self.open = 0

    def ask(self, at, face, method, args=None, then=None):
        def done(bus, result):
            self.open -= 1
            try:
                told = bus.call_finish(result).unpack()
            except GLib.Error:
                told = None
            if then:
                then(told[0] if told else None)
            if self.open == 0:
                self.loop.quit()

        self.open += 1
        self.bus.call(at[0], at[1], face, method, args, None, Gio.DBusCallFlags.NONE, CALL_MS, None, done)

    def get(self, at, face, name, then):
        args = GLib.Variant("(ss)", (A11Y + face, name))
        self.ask(at, "org.freedesktop.DBus.Properties", "Get", args, then)

    def wait(self):
        if self.open:
            self.loop.run()

    def tell(self, at, face, method, args=None):
        try:
            told = self.bus.call_sync(
                at[0], at[1], A11Y + face, method, args, None, Gio.DBusCallFlags.NONE, CALL_MS * 2
            ).unpack()
            return told[0] if told else True
        except GLib.Error as error:
            raise Failed(error.message)


class Node:
    def __init__(self, at, parent=None, window="", placed=True):
        self.at, self.parent, self.window, self.placed = at, parent, window, placed
        self.label, self.role, self.states, self.box, self.faces = "", "", 0, None, []

    @property
    def name(self):
        return self.label.strip()

    def has(self, state):
        return bool(self.states >> state & 1)


def walk(bus, window, is_wayland):
    """All that is seen, those of a window after it."""
    found, windows, begun = [], [], time.monotonic()
    cut = False
    apps = []
    bus.ask(("org.a11y.atspi.Registry", ROOT), A11Y + "Accessible", "GetChildren", None, lambda all: apps.extend(all or []))
    bus.wait()
    level = []
    for at in apps:
        app = Node(tuple(at))
        app.toolkit = app.version = ""
        bus.get(app.at, "Application", "ToolkitName", lambda told, app=app: setattr(app, "toolkit", told or ""))
        bus.get(app.at, "Application", "Version", lambda told, app=app: setattr(app, "version", told or ""))
        bus.get(app.at, "Accessible", "Name", lambda told, app=app: setattr(app, "label", told or ""))
        level.append(app)
    bus.wait()
    for app in level:
        # These know only where something is in their own window, not where that is.
        is_new_gtk = app.toolkit.lower() == "gtk" and app.version.split(".")[0].isdigit() and int(app.version.split(".")[0]) >= 4
        app.placed = app.name == "gnome-shell" or not (is_wayland or is_new_gtk)
    depth = 0
    while level:
        if len(found) > MOST_NODES or time.monotonic() - begun > MOST_SECONDS:
            cut = True
            break
        below = []
        for node in level:
            def more(all, node=node):
                nonlocal cut
                all = all or []
                cut = cut or len(all) > MOST_CHILDREN
                below.extend(Node(tuple(at), node, node.window, node.placed) for at in all[:MOST_CHILDREN])

            bus.ask(node.at, A11Y + "Accessible", "GetChildren", None, more)
        bus.wait()
        for node in below:
            bus.get(node.at, "Accessible", "Name", lambda told, node=node: setattr(node, "label", told or ""))
            bus.ask(node.at, A11Y + "Accessible", "GetRoleName", None, lambda told, node=node: setattr(node, "role", told or ""))
            bus.ask(
                node.at, A11Y + "Accessible", "GetState", None,
                lambda told, node=node: setattr(node, "states", told[0] | told[1] << 32 if told else 0),
            )
        bus.wait()
        # A button with only a picture often has a tooltip.
        for node in below:
            if not node.name and node.has(SHOWING):
                bus.get(node.at, "Accessible", "Description", lambda told, node=node: setattr(node, "label", told or ""))
        bus.wait()
        level = []
        for node in below:
            if depth == 0:
                # A panel or the desktop has no title.
                node.window = node.name or node.parent.name
                if node.has(SHOWING):
                    windows.append(node.window)
                if window and window.lower() not in node.window.lower():
                    continue
            # What is in one that is not seen is not seen either.
            if not node.has(SHOWING):
                continue
            found.append(node)
            level.append(node)
        depth += 1
    return found, cut, list(dict.fromkeys(windows))


def is_part(node, those):
    over = node.parent
    while over and over.parent and over.parent.parent:
        if id(over) in those and over.name == node.name:
            return True
        over = over.parent
    return False


def look(bus, nodes):
    for node in nodes:
        bus.ask(node.at, A11Y + "Accessible", "GetInterfaces", None, lambda told, node=node: setattr(node, "faces", told or []))
        bus.ask(
            node.at, A11Y + "Component", "GetExtents", GLib.Variant("(u)", (0,)),
            lambda told, node=node: setattr(node, "box", told),
        )
    bus.wait()


def is_seen(node, shown):
    """What is scrolled away may still say that it shows."""
    if not node.placed or not node.box:
        return True
    x, y, width, height = node.box
    if width <= 0 or height <= 0:
        return False
    x, y = x + width / 2, y + height / 2
    return shown is None or (0 <= x < shown[0] and 0 <= y < shown[1])


def able(node):
    can = []
    if A11Y + "Action" in node.faces:
        can.append("invoke")
    if A11Y + "Component" in node.faces:
        can.append("focus")
    if A11Y + "Value" in node.faces or (A11Y + "EditableText" in node.faces and node.has(EDITABLE)):
        can.append("set_value")
    return can


def told(node):
    one = {
        "name": node.name,
        "type": node.role,
        "window": node.window,
        "enabled": node.has(ENABLED) or node.has(SENSITIVE),
        "can": able(node),
    }
    states = [name for bit, name in STATES.items() if node.has(bit)]
    if states:
        one["states"] = states
    if node.placed and node.box:
        one["box"] = list(node.box)
    return one


def screen():
    """In X11, of which places are told."""
    try:
        x = ctypes.CDLL("libX11.so.6")
        x.XOpenDisplay.restype = ctypes.c_void_p
        shown = x.XOpenDisplay(None)
        if not shown:
            return None
        shown = ctypes.c_void_p(shown)
        return [x.XDisplayWidth(shown, 0), x.XDisplayHeight(shown, 0)]
    except (OSError, AttributeError):
        return None


def shell_size(bus, nodes):
    """In Wayland only GNOME's own shell knows its places, and its window is as large as the screen."""
    tops = [node for node in nodes if node.placed and not node.parent.parent]
    look(bus, tops)
    boxes = [node.box for node in tops if node.box]
    return max(([box[2], box[3]] for box in boxes if box[0] == 0 and box[1] == 0 and box[2] > 0), default=None)


def do(bus, node, action, value):
    if action == "invoke":
        if bus.tell(node.at, "Action", "DoAction", GLib.Variant("(i)", (0,))) is False:
            raise Failed("It cannot be pressed like that: use click")
    elif action == "focus":
        if bus.tell(node.at, "Component", "GrabFocus") is False:
            raise Failed("It does not take the focus: use click")
    elif action == "set_value":
        if A11Y + "EditableText" in node.faces:
            if bus.tell(node.at, "EditableText", "SetTextContents", GLib.Variant("(s)", (value,))) is False:
                raise Failed("It takes no text: click it and use type_text")
        else:
            args = GLib.Variant("(ssv)", (A11Y + "Value", "CurrentValue", GLib.Variant("d", float(value))))
            bus.bus.call_sync(
                node.at[0], node.at[1], "org.freedesktop.DBus.Properties", "Set", args, None,
                Gio.DBusCallFlags.NONE, CALL_MS,
            )


def main(wanted):
    bus = Bus()
    name, kind = (wanted.get("name") or "").lower(), wanted.get("control_type")
    is_wayland = os.environ.get("XDG_SESSION_TYPE") == "wayland"
    nodes, cut, windows = walk(bus, wanted.get("window"), is_wayland)
    if not nodes and not bus.was_on:
        time.sleep(1.5)
        nodes, cut, windows = walk(bus, wanted.get("window"), is_wayland)
    hits = [
        node
        for node in nodes
        if name in node.name.lower() and (is_kind(node.role, kind) if kind else node.name != "")
    ]
    # The words on a button have its name too, and are no other thing to press.
    alike = {id(node) for node in hits}
    hits = [node for node in hits if not is_part(node, alike)]
    look(bus, hits)
    shown = screen() or shell_size(bus, nodes)
    if not shown:
        # Places on a screen of unknown size are of no use.
        for node in hits:
            node.placed = False
    action = wanted.get("action")
    hits = [node for node in hits if is_seen(node, shown) and (action in (None, "click") or action in able(node))]
    hits.sort(key=lambda node: node.name.lower() != name)
    answer = {"count": len(hits), "cut": cut, "seen": len(nodes), "windows": windows[:30], "screen": shown, "wayland": is_wayland}
    if action is None:
        return {**answer, "elements": [told(node) for node in hits[: wanted.get("limit") or 30]]}
    exact = [node for node in hits if node.name.lower() == name]
    those = exact if name and exact else hits
    match = wanted.get("match")
    if match is None and len(those) != 1:
        return {**answer, "count": len(those), "elements": [told(node) for node in those[:30]]}
    if match is not None and match > len(those):
        return {**answer, "count": len(those), "elements": []}
    node = those[(match or 1) - 1]
    one = told(node)
    # Where it is not known where it is, it is pressed without the mouse.
    if action == "click" and "box" not in one:
        if "invoke" not in one["can"]:
            raise Failed("It is not told where on the screen it is, and it cannot be pressed without the mouse: use click with a text or a place")
        action = "invoke"
    if not one["enabled"]:
        raise Failed("It is disabled")
    do(bus, node, action, wanted.get("value") or "")
    return {**answer, "elements": [one], "done": action}


try:
    told_all = main(json.loads(base64.b64decode(sys.argv[1])))
except Failed as error:
    told_all = {"failed": str(error)}
except (GLib.Error, ValueError) as error:
    told_all = {"failed": getattr(error, "message", str(error))}
print(json.dumps(told_all))
