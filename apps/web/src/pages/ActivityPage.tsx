import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PRIORITY_LABELS, STATUS_LABELS, TYPE_LABELS, type ActivityItem, type Priority, type Status, type TicketType } from "@ticketing/shared";
import { api } from "../api";
import { Avatar } from "../components/Badges";
import { useLayout } from "../components/Layout";
import { errMsg, fullDate, timeAgo } from "../util";

function describe(e: ActivityItem): string {
  const status = (v: string | null) => (v && v in STATUS_LABELS ? STATUS_LABELS[v as Status] : v);
  switch (e.field) {
    case "created": return "created";
    case "status": return `moved from ${status(e.oldValue)} to ${status(e.newValue)}`;
    case "assignee": return e.newValue ? `assigned to ${e.newValue}` : "unassigned";
    case "priority": return `priority ${PRIORITY_LABELS[e.oldValue as Priority] ?? e.oldValue} to ${PRIORITY_LABELS[e.newValue as Priority] ?? e.newValue}`;
    case "type": return `type ${TYPE_LABELS[e.oldValue as TicketType] ?? e.oldValue} to ${TYPE_LABELS[e.newValue as TicketType] ?? e.newValue}`;
    case "description": return "description edited";
    case "title": return `renamed from "${e.oldValue}"`;
    case "due date": return e.newValue ? `due ${e.newValue}` : "due date cleared";
    case "sprint": return e.newValue ? `sprint ${e.newValue}` : "removed from sprint";
    case "link": return e.newValue ?? "relation removed";
    case "labels": return `labels: ${e.newValue ?? "none"}`;
    default: return `${e.field} changed`;
  }
}

/** Newest first, grouped by day. */
function groupByDay(items: ActivityItem[]): Array<[string, ActivityItem[]]> {
  const groups = new Map<string, ActivityItem[]>();
  for (const i of items) {
    const day = new Date(i.createdAt).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
    groups.set(day, [...(groups.get(day) ?? []), i]);
  }
  return [...groups];
}

export function ActivityPage() {
  const { project } = useLayout();
  const feed = useQuery({ queryKey: ["activity", project.id], queryFn: () => api.activity(project.id), refetchInterval: 60_000 });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p className="muted">Everything that changed in {project.name}, newest first.</p>
        </div>
      </div>
      {feed.isError && <div className="banner error">{errMsg(feed.error)}</div>}
      {feed.isPending && <div className="skeleton" style={{ height: 240 }} role="status" aria-label="Loading" />}
      {feed.data && feed.data.length === 0 && (
        <div className="empty">
          <h2>No activity yet</h2>
          <p className="muted">Changes to tickets show up here as they happen.</p>
        </div>
      )}
      {feed.data && groupByDay(feed.data).map(([day, items]) => (
        <section key={day} className="feed-day" aria-label={day}>
          <h2 className="side-h">{day}</h2>
          <ul className="feed">
            {items.map((e) => (
              <li key={e.id}>
                <Avatar name={e.actor.name} size={24} />
                <span className="feed-text">
                  <strong>{e.actor.name}</strong> <Link to={`/t/${e.ticketKey}`} className="key">{e.ticketKey}</Link>{" "}
                  <span className="feed-title">{e.ticketTitle}</span>
                  <span className="muted">{describe(e)}</span>
                </span>
                <time className="muted" title={fullDate(e.createdAt)}>{timeAgo(e.createdAt)}</time>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
