const SHAPES = {
  arrow: 'M2 2H14V14H11V7L3 15L1 13L9 5H2Z',
  stop: 'M3 3H13V13H3Z',
  check: 'M1 8L3 6L6 9L13 2L15 4L6 13Z',
  lock: 'M3 7H4V4L6 2H10L12 4V7H13V14H3ZM6 7H10V5L9 4H7L6 5Z',
  token: 'M1 4H15V12H1Z',
};

export function Glyph({ name }: { name: keyof typeof SHAPES }) {
  return (
    <svg className="glyph" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d={SHAPES[name]} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

/** An arrow that leaves and arrives again when its button is pointed at. */
export function ArrowSlot() {
  return (
    <span className="glyph-slot" aria-hidden="true">
      <Glyph name="arrow" />
      <Glyph name="arrow" />
    </span>
  );
}

const TOKEN = /(\[\[[A-Z][A-Z_]*_\d+\]\])/g;

export function Tokens({ text }: { text: string }) {
  return text.split(TOKEN).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part);
}
