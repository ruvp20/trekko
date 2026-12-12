import { HairlineLiveIcon, type LiveIconProps } from './icon-live';

const body = '<path d="M7.66 5.32 L10.86 8.52 C11.68 9.34 11.68 10.65 10.86 11.47 L7.66 14.68" class="lv-turn"/>';

/** Chevron, live. Collapsed → Expanded. Pass active to play the change. */
export function LiveChevronIcon(props: LiveIconProps) {
  return <HairlineLiveIcon {...props} body={body} />;
}
