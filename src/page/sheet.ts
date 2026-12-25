import { icon } from "./icons";

export function buttonOf(label: string, run: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.append(label);
  button.addEventListener("click", run);
  return button;
}

export function headed(text: string): HTMLElement {
  const head = document.createElement("h3");
  head.textContent = text;
  return head;
}

export function boxOf(name: string, inside: Node[]): HTMLElement {
  const box = document.createElement("div");
  box.className = name;
  box.append(...inside);
  return box;
}

/** Opens over the page, from its foot on a phone. */
export function openSheet(title: string, inside: Node[]): HTMLDialogElement {
  const sheet = document.createElement("dialog");
  sheet.ariaLabel = title;
  const name = document.createElement("h2");
  name.textContent = title;
  const head = document.createElement("header");
  const close = buttonOf("", () => sheet.close());
  close.ariaLabel = "Close";
  close.append(icon("close"));
  head.append(name, close);
  sheet.append(head, boxOf("inside", inside));
  // Beside it.
  sheet.addEventListener("click", ({ target }) => target === sheet && sheet.close());
  sheet.addEventListener("close", () => sheet.remove());
  document.body.append(sheet);
  // Else its first button has the focus, and looks as if it were chosen.
  sheet.tabIndex = -1;
  sheet.autofocus = true;
  sheet.showModal();
  return sheet;
}
