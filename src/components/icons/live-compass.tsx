import { HairlineLiveIcon, type LiveIconProps } from './icon-live';

const body = '<path d="M2 10 A8 8 0 1 0 18 10 A8 8 0 1 0 2 10 Z"/><g class="lv-heading"><path d="M12.38 8.48 L11.53 10.46 A0.55 0.55 0 0 1 10.63 10.63 L9.36 9.36 A0.55 0.55 0 0 1 9.53 8.46 L11.51 7.61 A0.66 0.66 0 0 1 12.38 8.48 Z" fill="currentColor" stroke="none"/><path d="M12.38 8.48 L11.30 11.01 A0.55 0.55 0 0 1 11.01 11.30 L8.48 12.38 A0.66 0.66 0 0 1 7.61 11.51 L8.69 8.98 A0.55 0.55 0 0 1 8.98 8.69 L11.51 7.61 A0.66 0.66 0 0 1 12.38 8.48 Z"/></g>';

/** Compass, live. Heading: pass value from 0 to 1 (0 is north and 1 a full turn). */
export function LiveCompassIcon(props: LiveIconProps) {
  return <HairlineLiveIcon {...props} body={body} />;
}
