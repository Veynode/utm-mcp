import {
  CirclePause,
  CirclePower,
  Monitor,
  Play,
  RefreshCw,
  Shield,
  Sparkles,
  TriangleAlert,
  Wrench,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { useStore } from "../store";

const ICONS = {
  busy: Spinner,
  off: CirclePower,
  paused: CirclePause,
  missing: Wrench,
  none: Monitor,
  failed: TriangleAlert,
};
const STEPS = { start: Play, try: Shield, ask: Sparkles, again: RefreshCw, choose: Monitor };

/** What there is to say in place of the screen. */
export function Words() {
  const { words } = useStore();
  if (!words) return null;
  const { kind, title, text, steps = [] } = words;
  const Kind = ICONS[kind];
  return (
    <Empty className="w-auto max-w-sm flex-none animate-in bg-background duration-200 fade-in-0">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="size-10">
          <Kind className="size-5" />
        </EmptyMedia>
        <EmptyTitle className="wrap-anywhere">{title}</EmptyTitle>
        {text && <EmptyDescription className="wrap-anywhere">{text}</EmptyDescription>}
      </EmptyHeader>
      {steps.length > 0 && (
        <EmptyContent className="flex-row flex-wrap justify-center">
          {steps.map((step, nth) => {
            const Icon = STEPS[step.kind];
            return (
              <Button
                key={step.label}
                variant={nth === 0 && (step.kind !== "choose" || steps.length === 1) ? "default" : "outline"}
                className="pointer-coarse:h-11 pointer-coarse:px-4"
                onClick={step.run}
              >
                <Icon /> {step.label}
              </Button>
            );
          })}
        </EmptyContent>
      )}
    </Empty>
  );
}
