import { HairlineLiveIcon, type LiveIconProps } from './icon-live';

const body = '<g class="lv-core"><circle cx="10" cy="10" r="3.2"/></g><path d="M15.86 10 L18 10 M14.33 14.33 L15.46 15.46 M10 15.86 L10 18 M5.66 14.33 L4.53 15.46 M4.13 10 L2 10 M5.66 5.66 L4.53 4.53 M10 4.13 L10 2 M14.33 5.66 L15.46 4.53" class="lv-rays"/><path d="M10 2.53 A5.6 5.6 0 0 0 17.46 10 A7.46 7.46 0 1 1 10 2.53 Z" class="lv-moon"/>';

/** Theme, live. Light → Dark. Pass active to play the change. */
export function LiveThemeIcon(props: LiveIconProps) {
  return <HairlineLiveIcon {...props} body={body} />;
}
