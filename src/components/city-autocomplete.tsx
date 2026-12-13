"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Loader2, MapPin, Navigation } from "lucide-react";
import { Field, fieldSurface, setNativeValue, useFieldIds, type FieldSize } from "./field";
import { enterStyle, themeVars, useDismiss, useFloating, usePresence } from "./floating";
import { usePortalTarget } from "./portal-root";
import { EASE_OUT, INTERACTION_FOCUS, interactionIcon, useInteractionReducedMotion } from "./ui-interaction-motion";
import {
  cacheResolvedPlace,
  searchCitySuggestions,
  searchOfflineCities,
  type CitySuggestion,
  type GeocodedPlace,
} from "@/lib/geocoder";
import { cn } from "@/lib/utils";

export interface CityAutocompleteProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size" | "onChange"> {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  size?: FieldSize;
  clearable?: boolean;
  value: string;
  onValueChange: (value: string) => void;
  onSelectPlace?: (place: GeocodedPlace | null) => void;
  iconType?: "pin" | "origin";
  className?: string;
}

function ClearIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="size-3.5">
      <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function CityAutocomplete({
  label,
  hint,
  error,
  size = "md",
  clearable = true,
  value,
  onValueChange,
  onSelectPlace,
  iconType = "pin",
  id,
  className = "",
  disabled,
  required,
  placeholder,
  ...props
}: CityAutocompleteProps) {
  const reduced = useInteractionReducedMotion();
  const ids = useFieldIds(id);
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const justSelectedRef = React.useRef(false);

  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [highlightedIndex, setHighlightedIndex] = React.useState(-1);
  const [remoteState, setRemoteState] = React.useState<{
    query: string;
    items: CitySuggestion[];
  } | null>(null);

  const trimmedValue = value.trim();
  const offlineSuggestions = React.useMemo(
    () => searchOfflineCities(trimmedValue, 8),
    [trimmedValue]
  );
  const suggestions =
    open && trimmedValue.length >= 2 && remoteState?.query === trimmedValue
      ? remoteState.items
      : offlineSuggestions;

  const { mounted, shown } = usePresence(open, 140);
  const portalTarget = usePortalTarget(anchorRef, mounted);
  const place = useFloating({
    open,
    anchor: anchorRef,
    floating: menuRef,
    side: "bottom",
    align: "start",
    offset: 6,
  });

  useDismiss(open, () => setOpen(false), [anchorRef, menuRef]);

  React.useEffect(() => {
    if (!open || trimmedValue.length < 2) {
      return;
    }
    if (justSelectedRef.current) {
      justSelectedRef.current = false;
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      void searchCitySuggestions(trimmedValue, controller.signal, 10)
        .then((next) => {
          if (!controller.signal.aborted) {
            setRemoteState({ query: trimmedValue, items: next });
            setHighlightedIndex(next.length > 0 ? 0 : -1);
            setLoading(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setLoading(false);
    };
  }, [trimmedValue, open]);

  const selectSuggestion = (item: CitySuggestion) => {
    justSelectedRef.current = true;
    const labelText = item.displayName || item.name;
    const resolved: GeocodedPlace = {
      lat: item.lat,
      lon: item.lon,
      displayName: labelText,
      country: item.country,
      precision: "exact",
    };
    cacheResolvedPlace(labelText, resolved);
    cacheResolvedPlace(item.name, resolved);
    onValueChange(labelText);
    onSelectPlace?.(resolved);
    setOpen(false);
    setLoading(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      setOpen(true);
      return;
    }
    if (!open || suggestions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter" && highlightedIndex >= 0 && suggestions[highlightedIndex]) {
      e.preventDefault();
      selectSuggestion(suggestions[highlightedIndex]);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  const sm = size === "sm";
  const showClear = clearable && value.length > 0 && !disabled;
  const listboxId = `${ids.id}-cities`;
  const [anchorWidth, setAnchorWidth] = React.useState<number>(260);
  const [popupThemeVars, setPopupThemeVars] = React.useState<React.CSSProperties>({});
  React.useLayoutEffect(() => {
    if (!open || !anchorRef.current) return;
    setAnchorWidth(Math.max(240, anchorRef.current.getBoundingClientRect().width));
    setPopupThemeVars(themeVars(anchorRef.current));
  }, [open]);

  return (
    <Field id={ids.id} label={label} hint={hint} error={error} required={required} className={className}>
      <div
        ref={anchorRef}
        className={`${fieldSurface({ invalid: !!error, disabled })} ${sm ? "h-7 text-[16px] sm:text-[12.5px]" : "h-9 text-[16px] sm:text-[13.5px]"}`}
      >
        <span className={`flex shrink-0 items-center text-muted-foreground ${sm ? "pl-2.5" : "pl-3.5"}`}>
          {iconType === "origin" ? <Navigation size={13} /> : <MapPin size={13} />}
        </span>
        <input
          ref={inputRef}
          id={ids.id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={
            open && highlightedIndex >= 0 ? `${listboxId}-${highlightedIndex}` : undefined
          }
          autoComplete="off"
          value={value}
          disabled={disabled}
          required={required}
          placeholder={placeholder}
          onFocus={() => {
            if (!disabled) setOpen(true);
          }}
          onClick={() => {
            if (!disabled && !open) setOpen(true);
          }}
          onChange={(e) => {
            justSelectedRef.current = false;
            setHighlightedIndex(0);
            onValueChange(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className={`h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/70 pl-2 ${clearable ? "pr-1" : "pr-3.5"}`}
          {...props}
        />
        {loading && (
          <Loader2 size={13} className="mr-1.5 shrink-0 animate-spin text-primary" aria-hidden />
        )}
        {clearable && (
          <span
            className="grid shrink-0"
            style={{
              gridTemplateColumns: showClear ? "1fr" : "0fr",
              transition: reduced ? "none" : `grid-template-columns 320ms ${EASE_OUT}`,
            }}
          >
            <span className="min-w-0 overflow-hidden">
              <button
                type="button"
                tabIndex={showClear ? 0 : -1}
                aria-hidden={!showClear}
                aria-label="Clear"
                onClick={() => {
                  onSelectPlace?.(null);
                  if (inputRef.current) {
                    setNativeValue(inputRef.current, "");
                    inputRef.current.focus();
                  } else {
                    onValueChange("");
                  }
                  setOpen(true);
                }}
                className={`mr-1 flex items-center justify-center rounded-full text-muted-foreground cursor-pointer hover:bg-accent hover:text-foreground ${sm ? "size-5" : "size-7"} ${INTERACTION_FOCUS}`}
                style={interactionIcon(showClear, reduced)}
              >
                <ClearIcon />
              </button>
            </span>
          </span>
        )}
      </div>

      {mounted &&
        portalTarget &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={typeof label === "string" ? `${label} city suggestions` : "City suggestions"}
            style={{
              ...popupThemeVars,
              position: "fixed",
              left: place.x,
              top: place.y,
              width: anchorWidth,
              transformOrigin: place.origin,
              visibility: place.ready ? "visible" : "hidden",
              ...enterStyle(shown && place.ready, place.side, reduced),
            }}
            className="z-[80] overflow-hidden rounded-[18px] border border-border bg-popover text-popover-foreground shadow-[0_18px_48px_-14px_rgba(12,33,24,0.22)]"
          >
            <div className="flex items-center justify-between border-b border-border/70 px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
              <span>{value.trim().length < 2 ? "Popular destinations" : "Matching cities worldwide"}</span>
              {loading && <span>Searching…</span>}
            </div>

            {suggestions.length === 0 ? (
              <div className="px-3.5 py-3 text-[12px] text-muted-foreground">
                {loading
                  ? "Searching cities worldwide…"
                  : `No exact catalog match for “${value.trim()}” — press Create trip to use as custom place.`}
              </div>
            ) : (
              <div className="max-h-60 overflow-y-auto overscroll-contain p-1.5 flex flex-col gap-0.5">
                {suggestions.map((item, index) => {
                  const active = index === highlightedIndex;
                  return (
                    <button
                      key={item.id}
                      id={`${listboxId}-${index}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectSuggestion(item);
                      }}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer",
                        active ? "bg-secondary text-foreground" : "hover:bg-accent/60"
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                          <MapPin size={12} />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-semibold text-foreground">
                            {item.name}
                          </div>
                          <div className="truncate text-[11px] text-muted-foreground">
                            {item.subtitle}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 text-[10px] font-mono text-muted-foreground/80 tabular-nums">
                        {item.lat.toFixed(1)}°, {item.lon.toFixed(1)}°
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>,
          portalTarget
        )}
    </Field>
  );
}

export default CityAutocomplete;
