import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CaretRight } from "@phosphor-icons/react";
import { canTransition, STATUSES, STATUS_LABELS, TRANSITIONS, type Status, type Ticket } from "@ticketing/shared";
import { timeAgo } from "../util";
import { Avatar, Labels, PriorityBadge, TypeBadge } from "./Badges";
import { Select } from "./Select";
import { DueDate } from "./TicketTable";

interface Props {
  tickets: Ticket[];
  onMove: (ticket: Ticket, to: Status) => void;
}

/**
 * Kanban board: one column per workflow status. Drag a card onto a column that is a valid
 * transition (the others dim), or use the card's "Move to" menu, which only offers valid
 * transitions. A column collapses to a slim rail with its count.
 */
export function Board({ tickets, onMove }: Props) {
  const navigate = useNavigate();
  const [dragging, setDragging] = useState<Ticket | null>(null);
  const [over, setOver] = useState<Status | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<Status>>(new Set());

  const toggle = (s: Status) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(s)) next.add(s);
      return next;
    });

  return (
    <div className="board" onDragEnd={() => (setDragging(null), setOver(null))}>
      {STATUSES.map((status) => {
        const items = tickets.filter((t) => t.status === status);
        const droppable = !!dragging && dragging.status !== status && canTransition(dragging.status, status);
        const blocked = !!dragging && dragging.status !== status && !droppable;
        const isOpen = !collapsed.has(status);
        return (
          <section
            key={status}
            className={`col status-${status.toLowerCase()} ${isOpen ? "" : "collapsed"} ${droppable ? "droppable" : ""} ${blocked ? "blocked" : ""} ${over === status && droppable ? "over" : ""}`}
            aria-label={`${STATUS_LABELS[status]} tickets`}
            onDragOver={(e) => {
              if (droppable) {
                e.preventDefault();
                setOver(status);
              }
            }}
            onDragLeave={() => setOver((o) => (o === status ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging && droppable) onMove(dragging, status);
              setDragging(null);
              setOver(null);
            }}
          >
            <h2 className={`col-head status-${status.toLowerCase()}`}>
              <button className="col-toggle" aria-expanded={isOpen} onClick={() => toggle(status)}>
                <span className="dot" aria-hidden />
                <span className="col-name">{STATUS_LABELS[status]}</span>
                <span className="count">{items.length}</span>
                <CaretRight className="col-caret" size={14} weight="bold" aria-hidden />
              </button>
            </h2>
            {isOpen && (
              <div className="col-body">
                {items.length === 0 && (
                  <p className="col-empty">{dragging ? "Drop here" : `No tickets ${status === "DONE" ? "finished" : "in this stage"} yet`}</p>
                )}
                {items.map((t) => (
                  <article
                    key={t.id}
                    className={`card ${dragging?.id === t.id ? "dragging" : ""}`}
                    data-row
                    data-key={t.key}
                    draggable
                    tabIndex={0}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", t.key);
                      e.dataTransfer.effectAllowed = "move";
                      setDragging(t);
                    }}
                    onClick={() => navigate(`/t/${t.key}`)}
                    onKeyDown={(e) => e.target === e.currentTarget && e.key === "Enter" && navigate(`/t/${t.key}`)}
                  >
                    <div className="card-top">
                      <span className="key">{t.key}</span>
                      <TypeBadge type={t.type} />
                    </div>
                    <h3 className="card-title">{t.title}</h3>
                    <Labels labels={t.labels} />
                    <div className="card-foot">
                      <PriorityBadge priority={t.priority} />
                      {t.dueDate && <DueDate ticket={t} />}
                      <span className="card-end">
                        {t.assignee ? <Avatar name={t.assignee.name} size={24} /> : <span className="unassigned">none</span>}
                      </span>
                    </div>
                    <div className="card-meta">
                      <time className="muted">{timeAgo(t.updatedAt)}</time>
                      <span className="card-move" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                        <Select
                          variant="row"
                          label={`Move ${t.key}`}
                          placeholder="Move to"
                          value=""
                          onChange={(v) => onMove(t, v as Status)}
                          options={TRANSITIONS[t.status].map((s) => ({ value: s, label: STATUS_LABELS[s] }))}
                        />
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
