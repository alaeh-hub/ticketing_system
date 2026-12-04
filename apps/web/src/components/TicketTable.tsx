import { Link, useNavigate } from "react-router-dom";
import type { Ticket } from "@ticketing/shared";
import { fullDate, timeAgo } from "../util";
import { Avatar, Labels, PriorityBadge, StatusBadge, TypeBadge } from "./Badges";

interface Props {
  tickets: Ticket[];
  selected: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onToggleAll: (all: boolean) => void;
}

export const isOverdue = (t: Pick<Ticket, "dueDate" | "status">) =>
  !!t.dueDate && t.status !== "DONE" && t.dueDate < new Date().toISOString().slice(0, 10);

export function DueDate({ ticket }: { ticket: Ticket }) {
  if (!ticket.dueDate) return <span className="muted">none</span>;
  const date = new Date(`${ticket.dueDate}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return <span className={isOverdue(ticket) ? "due overdue" : "due"}>{isOverdue(ticket) ? `${date}, overdue` : date}</span>;
}

export function TicketTable({ tickets, selected, onToggle, onToggleAll }: Props) {
  const navigate = useNavigate();
  const all = tickets.length > 0 && tickets.every((t) => selected.has(t.key));
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th className="check-cell">
              <input type="checkbox" aria-label="Select all tickets on this page" checked={all} onChange={(e) => onToggleAll(e.target.checked)} />
            </th>
            <th>Key</th>
            <th>Title</th>
            <th>Type</th>
            <th>Status</th>
            <th>Priority</th>
            <th>Assignee</th>
            <th>Due</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {tickets.map((t) => (
            <tr
              key={t.id}
              data-row
              data-key={t.key}
              tabIndex={0}
              aria-selected={selected.has(t.key)}
              onKeyDown={(e) => e.target === e.currentTarget && e.key === "Enter" && navigate(`/t/${t.key}`)}
            >
              <td className="check-cell">
                <input type="checkbox" aria-label={`Select ${t.key}`} checked={selected.has(t.key)} onChange={() => onToggle(t.key)} />
              </td>
              <td><Link className="key" to={`/t/${t.key}`}>{t.key}</Link></td>
              <td className="title-cell">
                <Link to={`/t/${t.key}`}>{t.title}</Link>
                <Labels labels={t.labels} />
              </td>
              <td><TypeBadge type={t.type} /></td>
              <td><StatusBadge status={t.status} /></td>
              <td><PriorityBadge priority={t.priority} /></td>
              <td>
                {t.assignee ? (
                  <span className="assignee"><Avatar name={t.assignee.name} size={22} />{t.assignee.name}</span>
                ) : (
                  <span className="unassigned">Unassigned</span>
                )}
              </td>
              <td><DueDate ticket={t} /></td>
              <td title={fullDate(t.updatedAt)}>{timeAgo(t.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
