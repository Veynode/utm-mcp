import { z } from "zod";

import { BUTTONS, type FromPage, HELD } from "../messages";
import { isKey } from "./codes";

const part = z.number().min(0).max(1);
const point = z.strictObject({ x: part, y: part });
const whole = z.int32().min(0);

const FROM_PAGE: z.ZodType<FromPage> = z.union([
  z.strictObject({ click: point, button: z.enum(BUTTONS) }),
  z.strictObject({ drag: point, to: point }),
  z.strictObject({ scroll: point, down: z.number().min(-100).max(100) }),
  z.strictObject({ pointer: point, buttons: z.int().min(0).max(7) }),
  z.strictObject({ wheel: point, down: z.int().min(-20).max(20) }),
  z.strictObject({ key: z.string().refine(isKey), held: z.array(z.enum(HELD)).max(HELD.length) }),
  z.strictObject({ hold: z.array(z.enum(HELD)).max(HELD.length) }),
  z.strictObject({ text: z.string().min(1).max(10_000), tell: z.literal(true).optional() }),
  z.strictObject({ do: z.enum(["screenshot", "text", "stop"]) }),
  z.strictObject({
    resize: z.strictObject({ width: z.int().min(640).max(3840), height: z.int().min(400).max(3840) }),
  }),
  z.strictObject({ keep: z.string().max(4096) }),
  z.strictObject({ seen: whole }),
]);

/** What a page says, or nothing if it is none of what it can say. */
export const fromPage = (said: unknown): FromPage | undefined => FROM_PAGE.safeParse(said).data;

/** As it comes on a connection of the page's own. */
export function fromText(message: string): FromPage | undefined {
  try {
    return fromPage(JSON.parse(message));
  } catch {
    return undefined;
  }
}
