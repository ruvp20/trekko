import { HairlineLiveIcon, type LiveIconProps } from './icon-live';

const body = '<path d="M2 10 A8 8 0 1 0 18 10 A8 8 0 1 0 2 10 Z"/><path d="M10 10 L10 6.77" class="lv-hour"/><path d="M10 10 L10 6.13" class="lv-minute"/>';

/** Clock, live. Time of day: pass value from 0 to 1 (0 is 12:00 and 1 is twelve hours later). */
export function LiveClockIcon(props: LiveIconProps) {
  return <HairlineLiveIcon {...props} body={body} />;
}
