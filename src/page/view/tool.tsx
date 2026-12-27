import type { ComponentProps, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Props = ComponentProps<typeof Button> & { label: string; side?: "top" | "bottom"; children: ReactNode };

/** A button that is an icon, and says under the pointer what it does. */
export function Tool({ label, side = "top", ...button }: Props) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={label} {...button} />} />
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}
