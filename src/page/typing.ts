import type { FromPage } from "../messages";
import { notify } from "./host";

/** Some soft keyboards tell nothing of a delete in an empty field. */
const FILLED = "  ";
/** The server takes no more in one. */
const MOST = 5000;

/** In pieces that it takes, and none of them ends within a letter. */
export function* piecesOf(text: string): Generator<string> {
  const letters = Array.from(text);
  for (let at = 0; at < letters.length; at += MOST) yield letters.slice(at, at + MOST).join("");
}

/** Where the middle of a field has to be as it takes focus, in px below the top of the page, if the host says so. */
let middle: number | undefined;
export const holdAt = (next: number) => void (middle = next);

/**
 * What is written with the keyboard of a phone goes to the machine. The field is there to bring it up. Answers what
 * sends a word that an input method is still making. `isHeld`: a key is down for the next letter, which does not wait.
 */
export function typing(
  field: HTMLTextAreaElement,
  send: (message: FromPage) => void,
  onChange: () => void,
  isMac: () => boolean,
  isHeld: () => boolean,
): () => void {
  /** The word that is being made, and what of it was sent already. */
  let [made, sent] = ["", ""];
  const fill = () => {
    field.value = FILLED;
    field.setSelectionRange(1, 1);
  };
  const write = (text: string) => {
    for (const piece of piecesOf(text)) send({ text: piece });
  };
  field.addEventListener("beforeinput", (event) => {
    // An input method makes a word first, which comes when it is done.
    if (event.isComposing) return;
    event.preventDefault();
    // iOS goes over to whole words when its key is held for long.
    if (event.inputType === "deleteWordBackward") send({ key: "Backspace", held: [isMac() ? "alt" : "control"] });
    else if (/^delete.*Backward$/.test(event.inputType)) write("\b");
    else if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") write("\n");
    else if (event.inputType.startsWith("insert")) write(event.data ?? event.dataTransfer?.getData("text/plain") ?? "");
  });
  const finish = () => {
    const text = made.startsWith(sent) ? made.slice(sent.length) : "";
    if (text === "") return;
    sent = made;
    // Most input methods end the word with that.
    fill();
    write(text);
  };
  field.addEventListener("compositionstart", () => ([made, sent] = ["", ""]));
  field.addEventListener("compositionupdate", ({ data }) => (made = data));
  field.addEventListener("input", () => isHeld() && finish());
  field.addEventListener("compositionend", ({ data }) => {
    made = data;
    finish();
    [made, sent] = ["", ""];
    fill();
  });
  // Veynode makes room for the keyboard once it hears of this. It is not of the spec: another host takes no notice.
  field.addEventListener("focus", () => {
    fill();
    hold(field);
    notify("veynode/notifications/typing", { typing: true });
    onChange();
  });
  field.addEventListener("blur", () => {
    notify("veynode/notifications/typing", { typing: false });
    onChange();
  });
  return finish;
}

/** iOS moves the window to a field that takes focus. For that moment the field is where Veynode wants it. */
function hold(field: HTMLElement): void {
  if (middle === undefined) return;
  const { top, height } = field.getBoundingClientRect();
  field.style.translate = `0 ${Math.round(middle - top - height / 2)}px`;
  const release = () => (field.style.translate = "");
  // Whichever is first.
  setTimeout(release);
  requestAnimationFrame(release);
}
