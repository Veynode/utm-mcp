import {
  Camera,
  Check,
  ChevronDown,
  createElement,
  type IconNode,
  Keyboard,
  MousePointer2,
  Pencil,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide";

const LENS: IconNode = [
  ["circle", { cx: 11, cy: 11, r: 8 }],
  ["path", { d: "m21 21-4.3-4.3" }],
];

const icons = {
  camera: Camera,
  check: Check,
  chevron: ChevronDown,
  keyboard: Keyboard,
  pointer: MousePointer2,
  pencil: Pencil,
  clear: Trash2,
  undo: Undo2,
  in: ZoomIn,
  out: ZoomOut,
  // Lucide has none for these.
  fit: [...LENS, ["path", { d: "M7.5 9.5v-2h2M12.5 7.5h2v2M14.5 12.5v2h-2M9.5 14.5h-2v-2" }]],
  actual: [...LENS, ["path", { d: "m9.7 8.8 1.5-1v6.4" }]],
} satisfies Record<string, IconNode>;

export type Icon = keyof typeof icons;

export function icon(name: Icon, className = ""): SVGElement {
  const drawn = createElement(icons[name], { "aria-hidden": "true", "stroke-width": 1.75 });
  if (className) drawn.setAttribute("class", className);
  return drawn;
}
