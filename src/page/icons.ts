import {
  Camera,
  Check,
  ChevronDown,
  Command,
  createElement,
  Ellipsis,
  type IconNode,
  Info,
  Keyboard,
  Mouse,
  MousePointer2,
  Pencil,
  Trash2,
  Undo2,
  X,
} from "lucide";

const icons = {
  camera: Camera,
  check: Check,
  chevron: ChevronDown,
  keyboard: Keyboard,
  pointer: MousePointer2,
  pencil: Pencil,
  mouse: Mouse,
  guide: Info,
  shortcuts: Command,
  close: X,
  clear: Trash2,
  undo: Undo2,
  more: Ellipsis,
  // Its point is where the pointer is.
  arrow: [["path", { d: "M1 1v17l4.2-4 2.6 6.2 3-1.3-2.6-6H14z", fill: "#000", stroke: "#fff" }]],
} satisfies Record<string, IconNode>;

export type Icon = keyof typeof icons;

export function icon(name: Icon, className = ""): SVGElement {
  const drawn = createElement(icons[name], { "aria-hidden": "true", "stroke-width": 1.75 });
  if (className) drawn.setAttribute("class", className);
  return drawn;
}
