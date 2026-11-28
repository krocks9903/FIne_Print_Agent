import { DocIcon } from "./Icons";
import { Logo } from "./Logo";
import { ProgressRing } from "./ProgressRing";

interface Props {
  title: string;
  file?: { name: string; sub: string } | null;
  /** center: text inside the spinning ring (e.g. "2/4" steps); label: its accessible name. */
  ring?: { percent: number; caption: string; spinning?: boolean; center?: string; label?: string } | null;
  actions?: React.ReactNode;
  /** Small note beside the status, e.g. the "AI-assisted analysis" label. */
  note?: React.ReactNode;
}

/** Logo (when there's no sidebar), page title, actions, file chip and progress ring. */
export function TopBar({ title, file, ring, actions, note }: Props) {
  return (
    <header className="topbar">
      <div className="topbar__brand">
        <Logo size={30} />
        <span>FinePrint</span>
      </div>
      <p className="topbar__title">{title}</p>
      <div className="topbar__right">
        {actions ? <div className="topbar__actions">{actions}</div> : null}
        {file ? (
          <div className="filechip" title={file.name}>
            <DocIcon size={18} />
            <span className="filechip__text">
              <span className="filechip__name">{file.name}</span>
              <span className="filechip__sub">{file.sub}</span>
            </span>
          </div>
        ) : null}
        {ring ? (
          <div className="topbar__ring">
            {ring.spinning ? <ProgressRing percent={ring.percent} spinning label={ring.label ?? ring.caption}>{ring.center}</ProgressRing> : <span className="completion-check" aria-hidden="true">✓</span>}
            <span className="topbar__ringcap">{ring.caption}</span>
          </div>
        ) : null}
        {note ? <div className="topbar__note">{note}</div> : null}
      </div>
    </header>
  );
}

