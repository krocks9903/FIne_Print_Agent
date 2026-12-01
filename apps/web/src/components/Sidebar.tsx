"use client";

import { PRIMARY_NAV, TOOL_NAV, type ViewId } from "./app/nav";
import { Logo } from "./Logo";

interface Props {
  view: ViewId;
  onView: (view: ViewId) => void;
}

/** Left nav on desktop; becomes a horizontal tab bar under 900px (CSS only). */
export function Sidebar({ view, onView }: Props) {
  const item = ({ id, label }: { id: ViewId; label: string }) => (
    <li key={id}>
      <button
        type="button"
        className="sidebar__item"
        aria-current={view === id ? "page" : undefined}
        onClick={() => onView(id)}
      >
        <span>{label}</span>
      </button>
    </li>
  );
  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <span className="sidebar__lockup">
          <Logo size={34} />
          <span>FinePrint</span>
        </span>
        <small>Lease &amp; Contract Scanner</small>
      </div>
      <nav aria-label="Analysis sections">
        <ul className="sidebar__list">{PRIMARY_NAV.map(item)}</ul>
        <p className="sidebar__group">Tools</p>
        <ul className="sidebar__list">{TOOL_NAV.map(item)}</ul>
      </nav>
      <p className="sidebar__tag">Understand any lease in minutes.</p>
    </aside>
  );
}
