import {
  Bus,
  CircleParking,
  Fuel,
  HeartPulse,
  Milestone,
  Music,
  ShoppingBasket,
  TrainFront,
} from "lucide-react";
import { CameraIcon } from "@/components/icons/camera";
import { CarIcon } from "@/components/icons/car";
import { CompassIcon } from "@/components/icons/compass";
import { HotelIcon } from "@/components/icons/hotel";
import { LuggageIcon } from "@/components/icons/luggage";
import { PlaneIcon } from "@/components/icons/plane";
import { ReceiptIcon } from "@/components/icons/receipt";
import { SparklesIcon } from "@/components/icons/sparkles";
import { TicketIcon } from "@/components/icons/ticket";
import { UtensilsIcon } from "@/components/icons/utensils";
import { resolveCategoryMeta } from "@/lib/trip-math";
import { cn } from "@/lib/utils";
import type { CategoryIconKey, ExpenseCategoryId, ExpenseCategoryMeta, StopKind } from "@/types/trip";

export function renderCategoryGlyph(iconKey: CategoryIconKey, size = 16) {
  switch (iconKey) {
    case "hotel":
      return <HotelIcon size={size} />;
    case "plane":
      return <PlaneIcon size={size} />;
    case "train":
      return <TrainFront size={size} />;
    case "bus":
      return <Bus size={size} />;
    case "car":
      return <CarIcon size={size} />;
    case "fuel":
      return <Fuel size={size} />;
    case "utensils":
      return <UtensilsIcon size={size} />;
    case "groceries":
      return <ShoppingBasket size={size} />;
    case "bag":
      return <LuggageIcon size={size} />;
    case "compass":
      return <CompassIcon size={size} />;
    case "camera":
      return <CameraIcon size={size} />;
    case "music":
      return <Music size={size} />;
    case "ticket":
      return <TicketIcon size={size} />;
    case "parking":
      return <CircleParking size={size} />;
    case "tolls":
      return <Milestone size={size} />;
    case "medical":
      return <HeartPulse size={size} />;
    case "receipt":
      return <ReceiptIcon size={size} />;
    case "sparkles":
    default:
      return <SparklesIcon size={size} />;
  }
}

export function CategoryIconBadge({
  category,
  customCategories,
  className,
}: {
  category: ExpenseCategoryId;
  customCategories?: ExpenseCategoryMeta[];
  className?: string;
}) {
  const meta = resolveCategoryMeta(category, customCategories);

  return (
    <span
      title={meta.label}
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary",
        className
      )}
    >
      {renderCategoryGlyph(meta.iconKey, 16)}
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
