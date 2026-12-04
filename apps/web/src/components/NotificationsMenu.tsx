import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "@phosphor-icons/react";
import { api } from "../api";
import { timeAgo } from "../util";

export function NotificationsMenu() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const data = useQuery({ queryKey: ["notifications"], queryFn: api.notifications, refetchInterval: 60_000 });
  const read = useMutation({
    mutationFn: (id?: number) => api.markRead(id),
    onSettled: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const unread = data.data?.unread ?? 0;
  const items = data.data?.items ?? [];

  return (
    <div className="notif" ref={ref}>
      <button
        className="btn-ghost icon-btn"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell size={18} weight={unread ? "fill" : "regular"} aria-hidden />
        {unread > 0 && <span className="notif-count">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="region" aria-label="Notifications">
          <div className="notif-head">
            <strong>Notifications</strong>
            {unread > 0 && <button className="btn-link" onClick={() => read.mutate(undefined)}>Mark all read</button>}
          </div>
          {items.length === 0 ? (
            <p className="muted notif-empty">Nothing yet. You will see assignments, mentions and status changes here.</p>
          ) : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    className={`notif-item ${n.read ? "" : "unread"}`}
                    onClick={() => {
                      if (!n.read) read.mutate(n.id);
                      setOpen(false);
                      if (n.ticketKey) navigate(`/t/${n.ticketKey}`);
                    }}
                  >
                    <span>{n.message}</span>
                    <span className="muted">{n.actor ? `${n.actor.name}, ` : ""}{timeAgo(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
