import { CarIcon } from "@/components/icons/car";
import { CompassIcon } from "@/components/icons/compass";
import { HotelIcon } from "@/components/icons/hotel";
import { LuggageIcon } from "@/components/icons/luggage";
import { PlaneIcon } from "@/components/icons/plane";
import { TicketIcon } from "@/components/icons/ticket";
import { UtensilsIcon } from "@/components/icons/utensils";
import { cn } from "@/lib/utils";
import type { ExpenseCategoryId, StopKind } from "@/types/trip";

export function CategoryIconBadge({
  category,
  className,
}: {
  category: ExpenseCategoryId;
  className?: string;
}) {
  const icon = (() => {
    switch (category) {
      case "stay":
        return <HotelIcon size={16} />;
      case "food":
        return <UtensilsIcon size={16} />;
      case "transport":
        return <CarIcon size={16} />;
      case "activities":
        return <TicketIcon size={16} />;
      case "gear":
        return <LuggageIcon size={16} />;
    }
  })();

  return (
    <span
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary",
        className
      )}
    >
      {icon}
    </span>
  );
}

export function StopKindBadge({
  kind,
  done,
  className,
}: {
  kind: StopKind;
  done?: boolean;
  className?: string;
}) {
  const icon = (() => {
    switch (kind) {
      case "transit":
        return <PlaneIcon size={16} />;
      case "stay":
        return <HotelIcon size={16} />;
      case "food":
        return <UtensilsIcon size={16} />;
      case "explore":
        return <CompassIcon size={16} />;
    }
  })();

  return (
    <span
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-lg border transition-colors",
        done
          ? "border-primary/20 bg-primary text-primary-foreground"
          : "border-border bg-secondary text-primary",
        className
      )}
    >
      {icon}
    </span>
  );
}
