import { AI_DISCLAIMER, CHECKED_FOR } from "@/lib/findings";
import { InfoIcon } from "./Icons";

/** Always visible: sets honest expectations about what the scan covers. */
export function Disclaimer({ onAbout }: { onAbout?: () => void }) {
  return (
    <aside className="disclaimer" aria-label="Limits of this tool">
      <InfoIcon size={16} />
      <div>
        <p>
          {AI_DISCLAIMER}
          {onAbout ? (
            <>
              {" "}
              <button type="button" className="link-btn disclaimer__about" onClick={onAbout}>
                About this analysis
              </button>
            </>
          ) : null}
        </p>
        <p className="disclaimer__scope">
          <strong>Checked for:</strong> {CHECKED_FOR}
        </p>
      </div>
    </aside>
  );
}
