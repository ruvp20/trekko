import { HairlineLiveIcon, type LiveIconProps } from './icon-live';

const body = '<path d="M3.76 10 L15.71 10 M10.52 4.28 L15.34 9.09 C15.83 9.59 15.83 10.40 15.34 10.90 L10.52 15.72" class="lv-trend"/>';

/** Trend, live. Change: pass value from 0 to 1 (0 is falling, 0.5 flat and 1 rising). */
export function LiveTrendIcon(props: LiveIconProps) {
  return <HairlineLiveIcon {...props} body={body} />;
}
