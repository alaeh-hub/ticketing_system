import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  TICKET_TYPES,
  TYPE_LABELS,
  type Priority,
  type Ticket,
  type TicketType,
  type User,
} from "@ticketing/shared";
import { Select } from "./Select";
import { MarkdownEditor } from "./MarkdownEditor";
import { api } from "../api";
import { errMsg } from "../util";

interface Props {
  projectId: number;
  projectKey: string;
  users: User[];
  onClose: () => void;
  onCreated: (t: Ticket) => void;
}

export const parseLabels = (s: string) =>
  s.split(",").map((x) => x.trim()).filter(Boolean);

export function TicketDialog({ projectId, projectKey, users, onClose, onCreated }: Props) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<TicketType>("TASK");
  const [priority, setPriority] = useState<Priority>("MEDIUM");
  const [assignee, setAssignee] = useState("");
  const [labels, setLabels] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [sprint, setSprint] = useState("");

  const m = useMutation({
    mutationFn: () =>
      api.createTicket({
        projectId,
        title,
        description,
        type,
        priority,
        assigneeId: assignee ? Number(assignee) : null,
        labels: parseLabels(labels),
        dueDate: dueDate || null,
        sprint: sprint.trim() || null,
      }),
    onSuccess: onCreated,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    m.mutate();
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <form className="dialog wide-dialog" role="dialog" aria-modal="true" aria-label="New ticket" onSubmit={submit}>
        <h2>New ticket in {projectKey}</h2>
        <label>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What needs to happen?" required minLength={3} maxLength={255} autoFocus />
        </label>
        <MarkdownEditor
          label="Description"
          value={description}
          onChange={setDescription}
          users={users}
          rows={5}
          placeholder="Steps to reproduce, context, acceptance criteria"
        />
        <div className="grid3">
          <label>
            Type
            <Select value={type} onChange={(v) => setType(v as TicketType)} options={TICKET_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))} />
          </label>
          <label>
            Priority
            <Select value={priority} onChange={(v) => setPriority(v as Priority)} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))} />
          </label>
          <label>
            Assignee
            <Select value={assignee} onChange={setAssignee} options={[{ value: "", label: "Unassigned" }, ...users.map((u) => ({ value: String(u.id), label: u.name }))]} />
          </label>
        </div>
        <div className="grid3">
          <label>
            Labels
            <input value={labels} onChange={(e) => setLabels(e.target.value)} placeholder="auth, frontend" />
          </label>
          <label>
            Due date
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          <label>
            Sprint
            <input value={sprint} onChange={(e) => setSprint(e.target.value)} placeholder="2026-w45" maxLength={40} />
          </label>
        </div>
        {m.isError && <div className="banner error" role="alert">{errMsg(m.error)}</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={m.isPending}>Create ticket</button>
        </div>
      </form>
    </div>
  );
}
