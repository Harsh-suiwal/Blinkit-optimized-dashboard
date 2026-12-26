/** Line drawings (24 x 24, stroke only) for the kind of product a name describes. Used by the Sleek look. */
const PATHS = {
  knife: 'M3 21l5 -5M7 13l9 -9c4 1 5 5 2 9l-5 5z',
  spoon: 'M12 12v9M12 12c-2.5 0 -4 -2 -4 -4.5s1.5 -4.5 4 -4.5s4 2 4 4.5s-1.5 4.5 -4 4.5',
  fork: 'M12 12v9M7 3v5c0 3 2 4 5 4s5 -1 5 -4v-5M12 3v9',
  brush: 'M12 13v8M8 3h8v7a3 3 0 0 1 -3 3h-2a3 3 0 0 1 -3 -3zM12 3v5',
};
export const BOX_ICON = 'M12 3l8 4.5v9l-8 4.5l-8 -4.5v-9zM12 12l8 -4.5M12 12v9M12 12l-8 -4.5';

/** The path to draw for a product. A box when the name says nothing about its kind. */
export function productIcon(name: string): string {
  if (/knife|cleaver|cutter|chopper/i.test(name) && !/fork|spoon/i.test(name)) return PATHS.knife;
  if (/fork/i.test(name)) return PATHS.fork;
  if (/brush|spatula/i.test(name)) return PATHS.brush;
  if (/spoon|ladle/i.test(name)) return PATHS.spoon;
  return BOX_ICON;
}
