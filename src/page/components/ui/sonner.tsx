import { Toaster as Sonner, type ToasterProps } from "sonner";
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react";

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          // Below what is opened over the page: a message would cover its words.
          zIndex: 45,
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast pointer-events-none! inset-x-0 mx-auto! w-fit! max-w-[calc(100%-1.5rem)] px-3.5! py-2.5!",
          actionButton: "pointer-events-auto!",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
