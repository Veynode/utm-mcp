import type { Answer } from "./utm";

export const textOf = ({ content }: Answer) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
export const saying = (text: string): Answer => ({ content: [{ type: "text", text }] });
/** The same answer with more to say. */
export const withMore = (answer: Answer, more: string): Answer => ({
  ...answer,
  content: [...answer.content, { type: "text", text: more }],
});
