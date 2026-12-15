import { HairlineIcon, type IconProps } from './icon-base';

const o20 = '<path d="M8.32 7 L16.48 7 M3.52 13 L11.68 13"/><circle cx="6.16" cy="7" r="2.16"/><circle cx="13.84" cy="13" r="2.16"/>';
const s20 = '<path d="M8.32 7 L16.48 7 M3.52 13 L11.68 13"/><circle cx="6.16" cy="7" r="2.16" fill="currentColor"/><circle cx="13.84" cy="13" r="2.16" fill="currentColor"/>';
const o16 = '<path d="M6.65 5.25 L13.18 5.25 M2.81 10.75 L9.34 10.75"/><circle cx="4.92" cy="5.25" r="1.72"/><circle cx="11.07" cy="10.75" r="1.72"/>';
const s16 = '<path d="M6.65 5.25 L13.18 5.25 M2.81 10.75 L9.34 10.75"/><circle cx="4.92" cy="5.25" r="1.72" fill="currentColor"/><circle cx="11.07" cy="10.75" r="1.72" fill="currentColor"/>';
const data = { o20, s20: s20, o16, s16: s16 };

/** Settings 2 (Interface). Outline and Solid, drawn at 20 px and fitted to 16. */
export function Settings2Icon(props: IconProps) {
  return <HairlineIcon {...props} data={data} />;
}
