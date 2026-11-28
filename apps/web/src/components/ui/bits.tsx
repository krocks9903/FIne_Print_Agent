const BASIS_TEXT = {
  quoted: "Quoted",
  calculated: "Calculated",
  input: "Your input",
  not_stated: "Not stated",
} as const;

const BASIS_TITLE = {
  quoted: "This number appears in a verified quote from the document.",
  calculated: "Worked out by FinePrint with plain arithmetic from quoted numbers or your inputs.",
  input: "A value you entered; it does not come from the document.",
  not_stated: "The clause does not state an amount.",
} as const;

/** Where a number came from. Always shown next to amounts so quoted and computed values never blur. */
export function Basis({ basis }: { basis: keyof typeof BASIS_TEXT }) {
  return (
    <span className={`basis basis--${basis}`} title={BASIS_TITLE[basis]}>
      {BASIS_TEXT[basis]}
    </span>
  );
}
