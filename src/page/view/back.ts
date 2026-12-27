import { useRef } from "react";

import { now } from "../store";

const canvas = () => document.querySelector<HTMLElement>("#screen > canvas");
/**
 * Where the keys go after a menu. Whoever types in the machine goes on there, and whoever came to the menu by its button
 * goes on from that. What the menu has opened keeps them.
 */
export function useBack(): { note: (isOpen: boolean) => void; to: () => HTMLElement | boolean } {
  const had = useRef(false);
  return {
    note: (isOpen) => {
      if (isOpen) had.current = document.activeElement === canvas();
    },
    to: () => !(now().sheet ?? now().question) && ((had.current && canvas()) || true),
  };
}
