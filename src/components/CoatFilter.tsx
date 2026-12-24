import { coatTables } from '../lib/body';

/** SVG filter: the photograph's light and dark, in shades of one coat colour (works on file:// images, unlike a canvas). */
export function CoatFilter({ id, coat, mean }: { id: string; coat: string; mean: number }) {
  const [r, g, b] = coatTables(coat, mean);
  return (
    <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feColorMatrix type="matrix" values=".3 .59 .11 0 0 .3 .59 .11 0 0 .3 .59 .11 0 0 0 0 0 1 0" />
      <feComponentTransfer>
        <feFuncR type="table" tableValues={r} />
        <feFuncG type="table" tableValues={g} />
        <feFuncB type="table" tableValues={b} />
      </feComponentTransfer>
    </filter>
  );
}
