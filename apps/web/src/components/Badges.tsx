import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
  type Priority,
  type Status,
  type TicketType,
} from "@ticketing/shared";
import { initials } from "../util";

export const StatusBadge = ({ status }: { status: Status }) => (
  <span className={`badge status-${status.toLowerCase()}`}>
    <i className="dot" aria-hidden />
    {STATUS_LABELS[status]}
  </span>
);

export const PriorityBadge = ({ priority }: { priority: Priority }) => (
  <span className={`badge prio-text-${priority.toLowerCase()}`}>
    <i className="dot" aria-hidden />
    {PRIORITY_LABELS[priority]}
  </span>
);

export const TypeBadge = ({ type }: { type: TicketType }) => (
  <span className={`type type-${type.toLowerCase()}`}>{TYPE_LABELS[type]}</span>
);

export const Avatar = ({ name, size = 24 }: { name: string; size?: number }) => (
  <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.42 }} title={name} aria-label={name}>
    {initials(name)}
  </span>
);

export const Labels = ({ labels }: { labels: string[] }) =>
  labels.length ? (
    <span className="labels">
      {labels.map((l) => (
        <span key={l} className="label">
          {l}
        </span>
      ))}
    </span>
  ) : null;
